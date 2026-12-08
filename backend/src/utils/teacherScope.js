const Class = require('../models/Class');
const Subject = require('../models/Subject');
const AppError = require('../utils/AppError');

/**
 * Which classes a teacher is responsible for.
 *
 * Two things make a class theirs: being its form teacher
 * (`teacherProfile.classTeacherOf`) or being the class teacher of one of its
 * sections. Both are checked, because a school that runs sections sets the
 * second and leaves the first empty.
 *
 * This is the single definition of a teacher's scope. It was previously
 * implicit — the attendance page listed every class in the school and let a
 * teacher mark a register for any of them.
 */
const getTeacherClassIds = async (user) => {
  const own = user.teacherProfile?.classTeacherOf;

  const sectionClasses = await Class.find({
    'sections.classTeacher': user._id,
  }).select('_id');

  const ids = sectionClasses.map((c) => String(c._id));
  if (own) ids.push(String(own));

  return [...new Set(ids)];
};

/** The class documents themselves, for a picker. */
const getTeacherClasses = async (user) => {
  const own = user.teacherProfile?.classTeacherOf;

  return Class.find({
    isActive: true,
    $or: [
      { 'sections.classTeacher': user._id },
      ...(own ? [{ _id: own }] : []),
    ],
  })
    .select('name level academicYear sections')
    .sort({ name: 1 });
};

/**
 * Classes whose students a teacher may see.
 *
 * Deliberately wider than `getTeacherClassIds`. That one answers "may this
 * teacher act on this class" — mark its register, run its report — and a
 * subject teacher has no business doing either. But a subject teacher does
 * need the roster of every class their subject is offered in, or they cannot
 * enter a grade for it. Reading a roster and owning a class are two different
 * permissions, and conflating them either breaks grade entry or hands the
 * register to someone who teaches one period a week.
 */
const getTeacherRosterClassIds = async (user) => {
  const owned = await getTeacherClassIds(user);
  const taught = (user.teacherProfile?.subjectsTaught || []).map(String);

  const subjects = await Subject.find({
    $or: [
      ...(taught.length ? [{ _id: { $in: taught } }] : []),
      { teachers: user._id },
    ],
  }).select('classes');

  const ids = new Set(owned);
  subjects.forEach((subject) =>
    (subject.classes || []).forEach((c) => ids.add(String(c))),
  );

  return [...ids];
};

/**
 * The subjects a teacher teaches, whichever side recorded it. The admin can
 * assign from the teacher (`subjectsTaught`) or from the subject (`teachers`),
 * and nothing keeps the two in step, so reading only one rejected a teacher who
 * had been assigned from the other.
 */
const taughtSubjectFilter = (user) => {
  const taught = (user.teacherProfile?.subjectsTaught || []).map(String);
  return {
    $or: [
      ...(taught.length ? [{ _id: { $in: taught } }] : []),
      { teachers: user._id },
    ],
  };
};

/**
 * May this user enter or amend scores for a subject in a class?
 *
 * Whoever owns the class may enter any subject in it. Anyone else must teach the
 * subject AND it must be offered in this class: checking the subject alone let a
 * Maths teacher write Maths scores for every class in the school, including ones
 * whose roster they are not allowed to load.
 */
const canEnterScores = async (user, { classId, subjectId }) => {
  if (user.role === 'Admin') return true;
  if (user.role !== 'Teacher') return false;

  const owned = await getTeacherClassIds(user);
  if (owned.includes(String(classId))) return true;

  const subject = await Subject.exists({
    _id: subjectId,
    classes: classId,
    ...taughtSubjectFilter(user),
  });

  return Boolean(subject);
};

/**
 * Subjects whose results this user may read in a class. `null` means all of
 * them (an Admin, or a teacher who owns the class).
 */
const getVisibleSubjectIds = async (user, classId) => {
  if (user.role === 'Admin') return null;

  const owned = await getTeacherClassIds(user);
  if (owned.includes(String(classId))) return null;

  const ids = await Subject.find({
    classes: classId,
    ...taughtSubjectFilter(user),
  }).distinct('_id');

  return ids.map(String);
};

/**
 * Throw unless this user may act on the class. Admins may act on any.
 */
const assertClassAccess = async (user, classId) => {
  if (user.role === 'Admin') return;

  const ids = await getTeacherClassIds(user);

  if (!ids.includes(String(classId))) {
    throw AppError.forbidden(
      'You can only do this for a class you are assigned to.',
    );
  }
};

/**
 * Throw unless this user may see the students of this class.
 */
const assertRosterAccess = async (user, classId) => {
  if (user.role === 'Admin') return;

  const ids = await getTeacherRosterClassIds(user);

  if (!ids.includes(String(classId))) {
    throw AppError.forbidden(
      'You can only view students in a class you teach.',
    );
  }
};

/**
 * Is this subject taken in this class at all? Either side may say so: the
 * subject lists the class (`Subject.classes`, set on the Subjects page) or the
 * class lists the subject (`Class.subjects`). Nothing syncs them, so both are
 * read, as with a subject's teachers.
 *
 * A subject assigned to no class at all is not refused: a school that has not
 * set its subjects up yet must still be able to enter scores, and that is the
 * case `canEnterScores` already narrows to the class owner and an admin.
 *
 * This is what kept a Pre-Nursery card free of CCA. The admin's subject list
 * offered every subject in the school for every class, so a CCA score could be
 * filed under Pre-Nursery, where nobody takes it, and it then printed on the
 * child's report card as a subject they never had.
 */
const subjectOfferedIn = (subject, cls) => {
  const assigned = (subject?.classes || []).map(String);
  if (!assigned.length) return true;
  return (
    assigned.includes(String(cls?._id)) ||
    (cls?.subjects || []).map(String).includes(String(subject?._id))
  );
};

/** Throw unless the subject is taken in the class (see subjectOfferedIn). */
const assertSubjectOffered = async (subjectId, classId) => {
  const [subject, cls] = await Promise.all([
    Subject.findById(subjectId).select('name classes').lean(),
    Class.findById(classId).select('name subjects').lean(),
  ]);
  if (!subject) throw AppError.notFound('Subject not found');
  if (!cls) throw AppError.notFound('Class not found');
  if (!subjectOfferedIn(subject, cls)) {
    throw AppError.badRequest(
      `${subject.name} is not offered in ${cls.name}, so no score was saved. If it should be, add ${cls.name} to ${subject.name} on the Subjects page first.`,
    );
  }
};

module.exports = {
  getTeacherClassIds,
  getTeacherRosterClassIds,
  getTeacherClasses,
  assertClassAccess,
  assertRosterAccess,
  canEnterScores,
  getVisibleSubjectIds,
  subjectOfferedIn,
  assertSubjectOffered,
};
