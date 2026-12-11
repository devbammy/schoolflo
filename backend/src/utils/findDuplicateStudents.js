/**
 * List students who have more than one account, and what hangs off each copy.
 * Read-only: it changes nothing, and there is no --apply.
 *
 * Why it exists. A school reported three things at once: a student whose
 * results were withheld could still see them, a deactivated student could
 * still sign in, and duplicate names would not delete. Through the real
 * server each of the first two works: a withheld result answers 403 to the
 * student and the parent, and a deactivated account is refused at login, at
 * refresh and on every request. What explains all three is the same child
 * enrolled twice. The office withholds or deactivates the copy it finds on
 * the Students page, while the child signs in with the other copy's admission
 * number and the parent, linked to both, reads the other copy's scores. And a
 * copy that a register has been marked for, or a score filed against, has
 * records, so deleting it is refused.
 *
 * The student form had no check for this (a student with no email has nothing
 * unique to collide on); it now refuses a name already in the class, as the
 * CSV import does. This finds the copies made before.
 *
 * For each copy it prints the class, the admission number, whether it can
 * sign in, its results setting, when it last signed in (which copy the child
 * actually uses), its parents, and its records. A copy with no records can be
 * deleted on the Students page. One with records can be deactivated, which
 * takes it off registers and stops it signing in.
 *
 *   node src/utils/findDuplicateStudents.js
 */
require('dotenv').config();
const mongoose = require('mongoose');

/** One key per person: case, spacing and stray whitespace ignored. */
const nameKey = (first, last) =>
  [first, last]
    .map((v) =>
      String(v || '')
        .trim()
        .replace(/\s+/g, ' ')
        .toLowerCase(),
    )
    .join('|');

/**
 * Students grouped by name, only the groups with more than one account. Pure,
 * so it can be tested without a database. Namesakes in different classes are
 * listed too, because a duplicate is sometimes a copy left in last year's
 * class; `sameClass` says whether every copy is in one class.
 */
const duplicateGroups = (students) => {
  const groups = new Map();
  students.forEach((s) => {
    const key = nameKey(s.firstName, s.lastName);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(s);
  });

  return [...groups.values()]
    .filter((copies) => copies.length > 1)
    .map((copies) => ({
      name: `${copies[0].firstName} ${copies[0].lastName}`.trim(),
      sameClass:
        new Set(copies.map((c) => String(c.studentProfile?.class || '')))
          .size === 1,
      copies,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
};

/** The report's lines, read over the connection already open. */
const report = async () => {
  const User = require('../models/User');
  const Class = require('../models/Class');
  const { Payment } = require('../models/Fees');
  const Attendance = require('../models/Attendance');
  const Certificate = require('../models/Certificate');
  const { Submission } = require('../models/Assignment');
  const { Result } = require('../models/Exam');
  const { accessModeOf } = require('../services/resultAccessService');

  const lines = [];
  const say = (line) => lines.push(line);

  const students = await User.find({ role: 'Student' })
    .select(
      'firstName lastName isActive lastLogin createdAt studentProfile.class studentProfile.admissionNumber studentProfile.parentId studentProfile.resultsRelease studentProfile.resultsWithheld',
    )
    .lean();
  const groups = duplicateGroups(students);

  say(
    `Students: ${students.length}, names with more than one account: ${groups.length}`,
  );
  if (!groups.length) return lines;

  const classNames = new Map(
    (await Class.find({}).select('name').lean()).map((c) => [
      String(c._id),
      c.name,
    ]),
  );

  const ids = groups.flatMap((g) => g.copies.map((c) => c._id));
  const countBy = async (Model) =>
    new Map(
      (
        await Model.aggregate([
          { $match: { student: { $in: ids } } },
          { $group: { _id: '$student', n: { $sum: 1 } } },
        ])
      ).map((r) => [String(r._id), r.n]),
    );
  const [results, payments, attendance, certificates, submissions] =
    await Promise.all(
      [Result, Payment, Attendance, Certificate, Submission].map(countBy),
    );

  // Parents from both sides of the link, as utils/parentLookup.js reads them.
  const directIds = groups
    .flatMap((g) => g.copies.map((c) => c.studentProfile?.parentId))
    .filter(Boolean);
  const parents = await User.find({
    role: 'Parent',
    $or: [
      { 'parentProfile.children': { $in: ids } },
      { _id: { $in: directIds } },
    ],
  })
    .select('email parentProfile.children')
    .lean();
  const parentsOf = (student) => {
    const found = new Set(
      parents
        .filter((p) =>
          (p.parentProfile?.children || []).some(
            (c) => String(c) === String(student._id),
          ),
        )
        .map((p) => p.email),
    );
    const direct = student.studentProfile?.parentId;
    const linked =
      direct && parents.find((p) => String(p._id) === String(direct));
    if (linked) found.add(linked.email);
    else if (direct) found.add(`parent ${direct}`);
    return [...found];
  };

  const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : 'never');

  groups.forEach((g) => {
    say(
      `\n${g.name}: ${g.copies.length} accounts${g.sameClass ? '' : ' (in different classes)'}`,
    );
    g.copies
      .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt))
      .forEach((c) => {
        const id = String(c._id);
        const records = [
          [results.get(id), 'results'],
          [payments.get(id), 'payments'],
          [attendance.get(id), 'attendance'],
          [certificates.get(id), 'certificates'],
          [submissions.get(id), 'submissions'],
        ]
          .filter(([n]) => n)
          .map(([n, what]) => `${n} ${what}`);
        const family = parentsOf(c);
        say(
          `  ${c.studentProfile?.admissionNumber || id}` +
            ` · ${classNames.get(String(c.studentProfile?.class)) || 'no class'}` +
            ` · ${c.isActive === false ? 'DEACTIVATED' : 'active'}` +
            ` · results ${accessModeOf(c)}` +
            ` · created ${day(c.createdAt)}, last sign-in ${day(c.lastLogin)}` +
            `\n      parents: ${family.length ? family.join(', ') : 'none'}` +
            `\n      records: ${records.length ? records.join(', ') : 'none (can be deleted)'}`,
        );
      });
  });

  say(
    '\nNothing was changed. Any setting (withheld, deactivated) applies to one account only: set it on the copy the family uses, shown by its last sign-in.',
  );
  return lines;
};

const run = async () => {
  await require('../config/db')();
  (await report()).forEach((line) => console.log(line));
  await mongoose.disconnect();
};

if (require.main === module) {
  run().catch(async (err) => {
    console.error(err);
    await mongoose.disconnect();
    process.exit(1);
  });
}

module.exports = { duplicateGroups, nameKey, report };
