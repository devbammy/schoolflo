const express = require('express');
const router = express.Router();
const { body, query } = require('express-validator');
const { protect } = require('../middleware/auth');
const { authorize } = require('../middleware/rbac');
const validate = require('../middleware/validate');
const {
  uploadAvatar,
  uploadCsv,
  handleUploadErrors,
} = require('../services/fileService');
const {
  getUsers,
  getUserById,
  getUserProfile,
  updateUser,
  toggleUserStatus,
  deleteUser,
  uploadUserAvatar,
  getStudentsInClass,
  moveStudentsToSection,
} = require('../controllers/userController');
const {
  updateUserRules,
  idParam,
  resultsAccessRules,
} = require('../validators/academicValidators');
const {
  objectIdBody,
  objectIdParam,
  paginationQuery,
  sortQuery,
} = require('../validators/common');
const {
  previewUserImport,
  commitUserImport,
  downloadTemplate,
  getImportColumns,
} = require('../controllers/userImportController');
const { issueLoginSlip } = require('../controllers/loginSlipController');
const {
  getResultsAccess,
  setResultsAccess,
} = require('../controllers/resultAccessController');

// Bulk import. These sit above '/:id' for the same reason the student roster
// does — 'import' must never be read as a user id.
router.get('/import/columns', protect, authorize('Admin'), getImportColumns);

router.get('/import/template', protect, authorize('Admin'), downloadTemplate);

router.post(
  '/import/preview',
  protect,
  authorize('Admin'),
  uploadCsv.single('file'),
  handleUploadErrors,
  previewUserImport,
);

router.post('/import', protect, authorize('Admin'), commitUserImport);

// Static segments first: '/students/class/:classId' must be matched before
// anything that could treat 'students' as an :id.
router.get(
  '/students/class/:classId',
  protect,
  authorize('Admin', 'Teacher'),
  validate([objectIdParam('classId', 'Class id')]),
  getStudentsInClass,
);

// Move students between arms of their class. Above '/:id' like the others.
router.post(
  '/move-section',
  protect,
  authorize('Admin'),
  validate([
    objectIdBody('class', 'Class'),
    body('section')
      .isString()
      .trim()
      .notEmpty()
      .withMessage('Choose the arm to move them to.')
      .isLength({ max: 30 }),
    body('students')
      .isArray({ min: 1, max: 500 })
      .withMessage('Choose at least one student.'),
    body('students.*').isMongoId().withMessage('A student id is not valid.'),
  ]),
  moveStudentsToSection,
);

router.get(
  '/',
  protect,
  authorize('Admin'),
  validate([
    ...paginationQuery(),
    ...sortQuery(),
    query('section')
      .optional({ values: 'falsy' })
      .isString()
      .trim()
      .isLength({ max: 30 })
      .withMessage('Section is too long.'),
  ]),
  getUsers,
);

router.get(
  '/:id/profile',
  protect,
  authorize('Admin'),
  validate(idParam),
  getUserProfile,
);

router.get(
  '/:id',
  protect,
  authorize('Admin', 'Teacher'),
  validate(idParam),
  getUserById,
);

router.put(
  '/:id',
  protect,
  authorize('Admin'),
  validate(updateUserRules),
  updateUser,
);

// A student's results access: shown, withheld, or the school rule.
router.get(
  '/:id/results-access',
  protect,
  authorize('Admin'),
  validate(idParam),
  getResultsAccess,
);
router.put(
  '/:id/results-access',
  protect,
  authorize('Admin'),
  validate(resultsAccessRules),
  setResultsAccess,
);

// A new password for a student, returned once for a printed login slip.
router.post(
  '/:id/login-slip',
  protect,
  authorize('Admin'),
  validate(idParam),
  issueLoginSlip,
);

router.patch(
  '/:id/toggle-status',
  protect,
  authorize('Admin'),
  validate(idParam),
  toggleUserStatus,
);

router.delete(
  '/:id',
  protect,
  authorize('Admin'),
  validate(idParam),
  deleteUser,
);

router.post(
  '/:id/avatar',
  protect,
  uploadAvatar.single('avatar'),
  handleUploadErrors,
  validate(idParam),
  uploadUserAvatar,
);

module.exports = router;
