const mongoose = require('mongoose');
const { TERMS } = require('../config/constants');

/**
 * What the form teacher adds to a student's report card for a term, beside the
 * scores: the behaviour ratings and the teacher's comment.
 *
 * One per student per term. Kept apart from Result, which is one row per
 * subject: a comment about the child as a whole repeated on fourteen subject
 * rows would drift the first time one of them was edited.
 *
 * Entered by the class's form teacher (or an admin), and locked to teachers
 * once the class's results for the term are published, like the scores.
 */

// The traits on the school's printed card, in its order.
const BEHAVIOUR_TRAITS = [
  'punctuality',
  'attentiveness',
  'timeManagement',
  'creativity',
  'teamWork',
  'neatness',
  'sport',
];

const BEHAVIOUR_RATINGS = ['Excellent', 'Very Good', 'Good', 'Fair', 'Poor'];

const behaviourFields = Object.fromEntries(
  BEHAVIOUR_TRAITS.map((trait) => [
    trait,
    { type: String, enum: BEHAVIOUR_RATINGS },
  ]),
);

const ReportRemarkSchema = new mongoose.Schema(
  {
    student: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    class: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Class',
      required: true,
    },
    term: {
      type: String,
      enum: Object.values(TERMS),
      required: true,
    },
    academicYear: { type: String, required: true },
    behaviour: { type: new mongoose.Schema(behaviourFields, { _id: false }) },
    teacherComment: { type: String, trim: true, maxlength: 300 },
    // The head's comment, written by an admin. It used to be generated from
    // the student's grade (HEAD_COMMENTS), so every A1 in the school got the
    // same sentence; the school asked for it to be written per child,
    // "especially for SS1". A card with none prints the line blank.
    headComment: { type: String, trim: true, maxlength: 300 },
    // Days present and absent as the form teacher counts them. The card used
    // to take them only from the class register, which a school that keeps a
    // paper register never fills in, so the boxes printed empty. When set,
    // these are what the card prints; when not, the register still is.
    daysPresent: { type: Number, min: 0, max: 366 },
    daysAbsent: { type: Number, min: 0, max: 366 },
    enteredBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  },
  { timestamps: true },
);

ReportRemarkSchema.index(
  { student: 1, term: 1, academicYear: 1 },
  { unique: true },
);
ReportRemarkSchema.index({ class: 1, term: 1, academicYear: 1 });

const ReportRemark = mongoose.model('ReportRemark', ReportRemarkSchema);

module.exports = { ReportRemark, BEHAVIOUR_TRAITS, BEHAVIOUR_RATINGS };
