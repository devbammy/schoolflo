const express = require('express');
const router = express.Router();
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const {
  upsertResult,
  bulkUpsertResults,
  publishResults,
  getReportCard,
  getClassResults,
  getStudentResultHistory,
  getClassSummary,
  deleteResult,
  deleteSubjectResults,
  downloadClassReportCards,
} = require('../controllers/resultController');
const {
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
} = require('../validators/resultValidators');

router.post(
  '/',
  protect,
  authorize('Admin', 'Teacher'),
  validate(upsertResultRules),
  upsertResult,
);
router.post(
  '/bulk',
  protect,
  authorize('Admin', 'Teacher'),
  validate(bulkResultRules),
  bulkUpsertResults,
);
router.post(
  '/publish',
  protect,
  authorize('Admin'),
  validate(publishResultRules),
  publishResults,
);
router.get(
  '/report-card/:studentId',
  protect,
  validate(reportCardRules),
  getReportCard,
);
// A class's standings for a term, by arm or for the whole class. Above
// '/class/:classId' so 'summary' is never read as part of that route.
router.get(
  '/class/:classId/summary',
  protect,
  authorize('Admin'),
  validate(classSummaryRules),
  getClassSummary,
);
// Every report card in the class (or one arm) for a term, as one PDF to print.
router.get(
  '/class/:classId/report-cards',
  protect,
  authorize('Admin'),
  validate(classReportCardsRules),
  downloadClassReportCards,
);
router.get(
  '/class/:classId',
  protect,
  authorize('Admin', 'Teacher'),
  validate(classIdParamRules),
  getClassResults,
);
router.get(
  '/student/:studentId/history',
  protect,
  validate(studentIdParamRules),
  getStudentResultHistory,
);

// Remove every score in one subject for a class and term, for a subject filed
// in the wrong place. A POST with a body, not DELETE: the four fields that pick
// the scores are a body, and some proxies drop the body of a DELETE.
router.post(
  '/remove-subject',
  protect,
  authorize('Admin', 'Teacher'),
  validate(removeSubjectRules),
  deleteSubjectResults,
);

// Remove a score filed for a student who does not take the subject. Teachers
// within their scope until published; an admin at any time.
router.delete(
  '/:id',
  protect,
  authorize('Admin', 'Teacher'),
  validate(resultIdParamRules),
  deleteResult,
);

module.exports = router;
