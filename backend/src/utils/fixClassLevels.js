/**
 * Put every class on the grading scale its name says it belongs to.
 *
 * The class form defaulted its level to JSS, so a Basic 1 saved without
 * touching the dropdown was graded on the college scale (A1 from 90) instead
 * of the primary one (A1 from 80), and the school saw its primary classes
 * split across two scales. Creating or editing a class now refuses that
 * contradiction (classController.assertLevelFitsName); this corrects the
 * classes saved before it.
 *
 * Only a class whose name is recognised (Pre-Nursery, Nursery, KG, Basic 1–9,
 * Primary 1–6, JSS, SS) and whose level is on the other scale is changed.
 * A class named anything else is listed and left alone.
 *
 * A Result stores its grade, so changing a level does not regrade anything by
 * itself. Run `pnpm migrate:grades` and then `pnpm migrate:grades:apply`
 * afterwards.
 *
 * Read-only by default.
 *
 *   node src/utils/fixClassLevels.js            # report only
 *   node src/utils/fixClassLevels.js --apply    # write
 */
require('dotenv').config();
const mongoose = require('mongoose');
const connectDB = require('../config/db');
const Class = require('../models/Class');
const { gradeScaleKey, levelForClassName } = require('../config/constants');

const APPLY = process.argv.includes('--apply');

/**
 * The level a class should be moved to, or null if it is already on the right
 * scale or its name says nothing. Pure, so it can be tested without a database.
 */
const correctedLevel = ({ name, level }) => {
  const expected = levelForClassName(name);
  if (!expected) return null;
  return gradeScaleKey(expected) === gradeScaleKey(level) ? null : expected;
};

const run = async () => {
  await connectDB();

  const classes = await Class.find({})
    .select('name level isActive')
    .collation({ locale: 'en', numericOrdering: true })
    .sort({ name: 1 })
    .lean();

  const changes = [];
  const unread = [];
  classes.forEach((cls) => {
    const to = correctedLevel(cls);
    if (to) changes.push({ ...cls, to });
    else if (!levelForClassName(cls.name)) unread.push(cls);
  });

  console.log(
    `Classes: ${classes.length}, on the wrong scale: ${changes.length}`,
  );
  changes.forEach((c) =>
    console.log(
      `  ${c.name}${c.isActive ? '' : ' (deactivated)'}: ${c.level} → ${c.to} ` +
        `(${gradeScaleKey(c.level)} scale → ${gradeScaleKey(c.to)} scale)`,
    ),
  );
  if (unread.length) {
    console.log(
      `Not recognised from the name, left as they are: ${unread
        .map((c) => `${c.name} (${c.level})`)
        .join(', ')}`,
    );
  }

  if (APPLY && changes.length) {
    for (const c of changes) {
      await Class.updateOne({ _id: c._id }, { $set: { level: c.to } });
    }
    console.log(`Updated ${changes.length} class(es).`);
  }

  if (changes.length) {
    console.log(
      APPLY
        ? 'Now run `pnpm migrate:grades` and then `pnpm migrate:grades:apply` to regrade their results.'
        : 'Nothing written. Run `pnpm migrate:class-levels:apply` to change them.',
    );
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

module.exports = { correctedLevel };
