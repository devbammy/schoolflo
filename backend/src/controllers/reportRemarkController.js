const mongoose = require('mongoose');
const User = require('../models/User');
const Class = require('../models/Class');
const Attendance = require('../models/Attendance');
const { Result, calculateGrade } = require('../models/Exam');
const { HEAD_COMMENTS } = require('../config/constants');
const {
  ReportRemark,
  BEHAVIOUR_TRAITS,
  BEHAVIOUR_RATINGS,
} = require('../models/ReportRemark');
const AppError = require('../utils/AppError');
const { sendSuccess } = require('../utils/apiResponse');
const { assertClassAccess } = require('../utils/teacherScope');
const { ENROLLED_FILTER } = require('../utils/enrolment');
const escapeRegex = require('../utils/escapeRegex');
const audit = require('../services/auditService');

/**
 * Behaviour ratings and the teacher's comment on each report card, entered by
 * the class's form teacher (or an admin). Not by subject teachers: the school
 * wants one voice per child, and these are about the child, not a subject.
 *
 * Locked to teachers once the class's results for the term are published, the
 * same as scores, so what a parent read is not quietly changed afterwards.
 */

const isPublished = (classId, term, academicYear) =>
  Result.exists({ class: classId, term, academicYear, isPublished: true });

const sectionFilter = (section) =>
  section
    ? {
        'studentProfile.section': new RegExp(
          `^${escapeRegex(String(section).trim())}$`,
          'i',
        ),
      }
    : {};

// @desc    The class (or one arm), with each student's behaviour and comment
// @route   GET /api/v1/report-remarks?class=&term=&academicYear=&section=
// @access  Form teacher of the class, Admin
const getClassRemarks = async (req, res) => {
  const { class: classId, term, academicYear, section } = req.query;
  await assertClassAccess(req.user, classId);

  const students = await User.find({
    role: 'Student',
    'studentProfile.class': classId,
    ...ENROLLED_FILTER,
    ...sectionFilter(section),
  })
    .select(
      'firstName lastName studentProfile.section studentProfile.admissionNumber',
    )
    .collation({ locale: 'en', strength: 2 })
    .sort({ lastName: 1, firstName: 1 })
    .lean();

  const remarks = await ReportRemark.find({
    student: { $in: students.map((s) => s._id) },
    term,
    academicYear,
  })
    .select(
      'student behaviour teacherComment headComment daysPresent daysAbsent',
    )
    .lean();
  const byStudent = new Map(remarks.map((r) => [String(r.student), r]));

  const published = Boolean(await isPublished(classId, term, academicYear));
  const isAdmin = req.user.role === 'Admin';

  // What the register says, beside each box, so the teacher has a starting
  // point and can see when their count disagrees with it.
  const register = await registerCounts(
    students.map((s) => s._id),
    term,
    academicYear,
  );

  // For the admin only: the comment the portal used to print automatically,
  // offered as a suggestion they may take, edit or ignore. Never printed
  // unless saved.
  const suggestions = isAdmin
    ? await suggestedHeadComments(classId, term, academicYear)
    : new Map();

  return sendSuccess(res, 200, 'Report remarks', {
    traits: BEHAVIOUR_TRAITS,
    ratings: BEHAVIOUR_RATINGS,
    published,
    locked: published && !isAdmin,
    // Only an admin writes the head's comment; a teacher's page has no column.
    canWriteHeadComment: isAdmin,
    students: students.map((s) => {
      const id = String(s._id);
      const remark = byStudent.get(id);
      return {
        _id: s._id,
        firstName: s.firstName,
        lastName: s.lastName,
        section: s.studentProfile?.section || null,
        admissionNumber: s.studentProfile?.admissionNumber || null,
        behaviour: remark?.behaviour || {},
        teacherComment: remark?.teacherComment || '',
        daysPresent: remark?.daysPresent ?? null,
        daysAbsent: remark?.daysAbsent ?? null,
        register: register.get(id) || null,
        ...(isAdmin && {
          headComment: remark?.headComment || '',
          suggestedHeadComment: suggestions.get(id) || '',
        }),
      };
    }),
  });
};

/** Days present and absent per student from the class register, if kept. */
const registerCounts = async (studentIds, term, academicYear) => {
  const rows = await Attendance.aggregate([
    { $match: { student: { $in: studentIds }, term, academicYear } },
    {
      $group: {
        _id: { student: '$student', status: '$status' },
        n: { $sum: 1 },
      },
    },
  ]);
  const counts = new Map();
  rows.forEach(({ _id, n }) => {
    const id = String(_id.student);
    const c = counts.get(id) || { daysPresent: 0, daysAbsent: 0 };
    // As on the card: Late was in school, Excused was not.
    if (_id.status === 'Present' || _id.status === 'Late') c.daysPresent += n;
    else c.daysAbsent += n;
    counts.set(id, c);
  });
  return counts;
};

/**
 * The comment HEAD_COMMENTS gives each student's average this term, on their
 * class's scale, drafts included (the admin writes comments before
 * publishing).
 */
const suggestedHeadComments = async (classId, term, academicYear) => {
  const [rows, cls] = await Promise.all([
    Result.aggregate([
      {
        $match: {
          class: new mongoose.Types.ObjectId(String(classId)),
          term,
          academicYear,
        },
      },
      { $group: { _id: '$student', avg: { $avg: '$totalScore' } } },
    ]),
    Class.findById(classId).select('level').lean(),
  ]);
  return new Map(
    rows.map((r) => [
      String(r._id),
      HEAD_COMMENTS[calculateGrade(round2(r.avg), cls?.level).grade] || '',
    ]),
  );
};

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// @desc    Save behaviour ratings and comments for students of one class
// @route   PUT /api/v1/report-remarks   { class, term, academicYear, remarks }
// @access  Form teacher of the class, Admin
const saveClassRemarks = async (req, res) => {
  const { class: classId, term, academicYear, remarks } = req.body;
  await assertClassAccess(req.user, classId);

  if (
    req.user.role !== 'Admin' &&
    (await isPublished(classId, term, academicYear))
  ) {
    throw AppError.forbidden(
      'Results for this class and term are published, so behaviour and comments are locked. Ask an administrator to correct them.',
    );
  }

  // The head's comment is the head's: a form teacher's save may not carry it,
  // or a teacher could put words on the card above the head's signature.
  if (
    req.user.role !== 'Admin' &&
    remarks.some((r) => r.headComment !== undefined)
  ) {
    throw AppError.forbidden(
      "Only an administrator can write the head's comment.",
    );
  }

  // Every row must be a student of this class, or nothing is saved: a form
  // teacher's access is to their class, not to whichever id the browser sent.
  const ids = remarks.map((r) => r.student);
  const inClass = await User.countDocuments({
    _id: { $in: ids },
    role: 'Student',
    'studentProfile.class': classId,
  });
  if (inClass !== new Set(ids.map(String)).size) {
    throw AppError.badRequest(
      'Some of these students are not in this class. Nothing was saved.',
    );
  }

  // ReportRemark has no save hooks, so a bulkWrite loses nothing. Only the
  // traits sent are written, each by its own path, so saving one column does
  // not blank the others.
  const operations = remarks.map((row) => {
    const { student, behaviour = {} } = row;
    const set = { class: classId, enteredBy: req.user._id };
    const unset = {};
    BEHAVIOUR_TRAITS.forEach((trait) => {
      if (!(trait in behaviour)) return;
      if (behaviour[trait]) set[`behaviour.${trait}`] = behaviour[trait];
      else unset[`behaviour.${trait}`] = '';
    });
    // Text: empty clears. Days: a number (0 included) sets, empty or null
    // clears, so the card falls back to the register.
    ['teacherComment', 'headComment'].forEach((field) => {
      if (row[field] === undefined) return;
      if (row[field]) set[field] = row[field];
      else unset[field] = '';
    });
    ['daysPresent', 'daysAbsent'].forEach((field) => {
      if (row[field] === undefined) return;
      if (Number.isInteger(row[field])) set[field] = row[field];
      else unset[field] = '';
    });
    return {
      updateOne: {
        filter: { student, term, academicYear },
        update: {
          $set: set,
          ...(Object.keys(unset).length ? { $unset: unset } : {}),
          $setOnInsert: { student, term, academicYear },
        },
        upsert: true,
      },
    };
  });

  await ReportRemark.bulkWrite(operations);

  await audit.record(req, {
    action: 'report.remarks',
    entity: 'ReportRemark',
    entityLabel: `${remarks.length} student(s), ${term} ${academicYear}`,
    meta: { class: classId, term, academicYear, students: remarks.length },
  });

  return sendSuccess(res, 200, `Saved for ${remarks.length} student(s)`, {
    saved: remarks.length,
  });
};

module.exports = { getClassRemarks, saveClassRemarks };
