const { body, query } = require('express-validator');
const { SCORE_COMPONENTS } = require('../utils/scoreValidation');
const {
  objectIdBody,
  objectIdParam,
  optionalObjectIdBody,
  stringBody,
  termBody,
  termQuery,
  academicYearBody,
  academicYearQuery,
} = require('./common');

/**
 * Score component rules.
 *
 * These duplicate the caps enforced in utils/scoreValidation.js on purpose:
 * this layer rejects malformed requests at the edge with per-field messages,
 * while scoreValidation remains the authority applied to every write path
 * (including any future importer that does not go through these routes).
 * Both read their bounds from SCORE_BREAKDOWN, so they cannot drift apart.
 */
const scoreRules = (prefix) =>
  SCORE_COMPONENTS.map(({ key, label, max }) =>
    body(`${prefix}.${key}`)
      .optional({ values: 'null' })
      .isFloat({ min: 0, max })
      .withMessage(`${label} must be between 0 and ${max}.`)
      .toFloat(),
  );

const upsertResultRules = [
  objectIdBody('student', 'Student'),
  objectIdBody('class', 'Class'),
  objectIdBody('subject', 'Subject'),
  optionalObjectIdBody('exam', 'Exam'),
  termBody(),
  academicYearBody(),
  ...scoreRules('scores'),
  stringBody('teacherComment', 'Teacher comment', { optional: true, max: 500 }),
];

const bulkResultRules = [
  objectIdBody('class', 'Class'),
  objectIdBody('subject', 'Subject'),
  termBody(),
  academicYearBody(),
  body('results')
    .isArray({ min: 1, max: 200 })
    .withMessage('Provide between 1 and 200 results.'),
  body('results.*.student')
    .isMongoId()
    .withMessage('Each row needs a valid student id.'),
  ...scoreRules('results.*.scores'),
  body('results.*.teacherComment')
    .optional({ values: 'falsy' })
    .isString()
    .trim()
    .isLength({ max: 500 })
    .withMessage('Teacher comment is too long.'),
];

const publishResultRules = [
  objectIdBody('class', 'Class'),
  termBody(),
  academicYearBody(),
];

// `preview` is honoured for an admin only (resultController), but its shape is
// checked for everyone.
const previewQuery = () =>
  query('preview')
    .optional()
    .isIn(['true', 'false'])
    .withMessage('preview must be true or false');

const reportCardRules = [
  objectIdParam('studentId', 'Student id'),
  termQuery(),
  academicYearQuery(),
  previewQuery(),
];

const studentIdParamRules = [objectIdParam('studentId', 'Student id')];
const classIdParamRules = [objectIdParam('classId', 'Class id')];
const classSummaryRules = [
  objectIdParam('classId', 'Class id'),
  previewQuery(),
];
const resultIdParamRules = [objectIdParam('id', 'Result id')];
// Every score in one subject for a class and term. All four are required: a
// missing term would otherwise widen the removal to every term on record.
const removeSubjectRules = [
  objectIdBody('class', 'Class'),
  objectIdBody('subject', 'Subject'),
  termBody(),
  academicYearBody(),
];
const classReportCardsRules = [
  objectIdParam('classId', 'Class id'),
  termQuery(),
  academicYearQuery(),
  query('section')
    .optional({ values: 'falsy' })
    .isString()
    .trim()
    .isLength({ max: 20 })
    .withMessage('Arm is too long.'),
  previewQuery(),
];

module.exports = {
  scoreRules,
  upsertResultRules,
  bulkResultRules,
  publishResultRules,
  reportCardRules,
  studentIdParamRules,
  classIdParamRules,
  classSummaryRules,
  resultIdParamRules,
  removeSubjectRules,
  classReportCardsRules,
};
