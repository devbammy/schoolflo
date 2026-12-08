/**
 * Find, and with --apply remove, scores filed under a class that does not take
 * the subject: a CCA score under Pre-Nursery, which then printed on the
 * child's report card as a subject they never had.
 *
 * Score entry now refuses such a score (teacherScope.assertSubjectOffered),
 * but the admin's subject list used to offer every subject for every class,
 * and the grades pages once filed a 0 for every blank box, so the ones saved
 * before are still there. "Not offered" is the same rule as at entry: the
 * subject is assigned to some classes, and neither it nor the class lists this
 * class. A subject assigned to no class is never touched.
 *
 * Read the report before applying. A score listed here may be a real one in a
 * subject the Subjects page simply forgot to assign to the class: if so, add
 * the class to the subject there and run this again, and it drops off the list.
 *
 * Removing a published score refreshes that class's statistics and positions
 * for the term and resyncs the student's CA tracker, as DELETE /results/:id
 * does.
 *
 * Read-only by default.
 *
 *   node src/utils/removeStrayResults.js            # report only
 *   node src/utils/removeStrayResults.js --apply    # remove
 */
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Class = require('../models/Class');
const Subject = require('../models/Subject');
const { Result } = require('../models/Exam');
const { subjectOfferedIn } = require('./teacherScope');

const APPLY = process.argv.includes('--apply');

/**
 * The results whose subject is not offered in their class. Pure, so it can be
 * tested without a database.
 *
 * @param {Array} results   { _id, class, subject, ... }
 * @param {Map} subjects    id -> { _id, name, classes }
 * @param {Map} classes     id -> { _id, name, subjects }
 */
const strayResults = (results, subjects, classes) =>
  results.filter((r) => {
    const subject = subjects.get(String(r.subject));
    const cls = classes.get(String(r.class));
    return subject && cls && !subjectOfferedIn(subject, cls);
  });

const run = async () => {
  await connectDB();
  // Loaded here, not at the top, so requiring this file for its pure helper
  // (the tests do) does not pull in the grading and CA services.
  const { computeClassStatistics } = require('../services/gradingService');
  const caTrackingService = require('../services/caTrackingService');

  const [subjectDocs, classDocs] = await Promise.all([
    Subject.find({}).select('name classes').lean(),
    Class.find({}).select('name subjects').lean(),
  ]);
  const subjects = new Map(subjectDocs.map((s) => [String(s._id), s]));
  const classes = new Map(classDocs.map((c) => [String(c._id), c]));

  const results = await Result.find({})
    .select('class subject student term academicYear totalScore isPublished')
    .lean();
  const stray = strayResults(results, subjects, classes);

  // One line per class, subject and term, which is how a school reads it.
  const groups = new Map();
  stray.forEach((r) => {
    const key = `${r.class}|${r.subject}|${r.academicYear}|${r.term}`;
    const g = groups.get(key) || {
      cls: classes.get(String(r.class)).name,
      subject: subjects.get(String(r.subject)).name,
      academicYear: r.academicYear,
      term: r.term,
      count: 0,
      published: 0,
      zeros: 0,
    };
    g.count += 1;
    if (r.isPublished) g.published += 1;
    if (!r.totalScore) g.zeros += 1;
    groups.set(key, g);
  });

  console.log(
    `Results: ${results.length}, in a subject the class does not take: ${stray.length}`,
  );
  [...groups.values()]
    .sort((a, b) =>
      `${a.cls}${a.subject}`.localeCompare(`${b.cls}${b.subject}`),
    )
    .forEach((g) =>
      console.log(
        `  ${g.cls} · ${g.subject} · ${g.term} ${g.academicYear}: ${g.count} score(s)` +
          ` (${g.published} published, ${g.zeros} of them 0)`,
      ),
    );

  if (!APPLY) {
    if (stray.length) {
      console.log(
        'Nothing removed. If a subject above IS taken in that class, add the class to it on the Subjects page instead. Then run `pnpm migrate:stray-results:apply`.',
      );
    }
    await mongoose.disconnect();
    return;
  }

  if (stray.length) {
    await Result.deleteMany({ _id: { $in: stray.map((r) => r._id) } });

    // Published ones were in the class figures and the CA trackers.
    const published = stray.filter((r) => r.isPublished);
    const terms = new Set(
      published.map((r) => `${r.class}|${r.term}|${r.academicYear}`),
    );
    for (const key of terms) {
      const [classId, term, academicYear] = key.split('|');
      await computeClassStatistics(classId, term, academicYear);
    }
    const trackers = new Set(
      published.map((r) => `${r.student}|${r.academicYear}`),
    );
    for (const key of trackers) {
      const [studentId, academicYear] = key.split('|');
      await caTrackingService
        .syncFromResults(studentId, academicYear)
        .catch((err) =>
          console.error(`CA tracker resync failed: ${err.message}`),
        );
    }
    console.log(`Removed ${stray.length} score(s).`);
  }

  await mongoose.disconnect();
};

if (require.main === module) {
  run().catch(async (err) => {
    console.error(err);
    await mongoose.disconnect();
    process.exit(1);
  });
}

module.exports = { strayResults };
