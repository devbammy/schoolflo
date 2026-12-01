/**
 * An admin previews report cards and standings before publishing. Nobody else
 * may see a draft: a teacher's preview would be a way round the publish step,
 * and a family must only ever see what has been released.
 */

const request = require('supertest');
const express = require('express');
require('express-async-errors');
const db = require('../setup/db');

jest.mock('../../src/services/jobQueue', () => ({
  enqueueEmail: jest.fn().mockResolvedValue({ success: true, queued: true }),
  enqueueBulkEmail: jest.fn().mockResolvedValue({ queued: 0, total: 0 }),
  startJobQueue: jest.fn(),
  stopJobQueue: jest.fn(),
}));

const User = require('../../src/models/User');
const Class = require('../../src/models/Class');
const Subject = require('../../src/models/Subject');
const { Result } = require('../../src/models/Exam');
const errorHandler = require('../../src/middleware/errorHandler');
const {
  getReportCard,
  getClassSummary,
} = require('../../src/controllers/resultController');

const YEAR = '2024/2025';
const TERM = 'First Term';

let actingUser;
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.user = actingUser;
  next();
});
app.get('/results/report-card/:studentId', getReportCard);
app.get('/results/class/:classId/summary', getClassSummary);
app.use(errorHandler);

let admin;
let teacher;
let jss2;
let maths;
let english;
let ada;
let bayo;

const file = (student, subject, total, isPublished) =>
  Result.create({
    student: student._id,
    class: jss2._id,
    subject: subject._id,
    term: TERM,
    academicYear: YEAR,
    isPublished,
    scores: {
      exam: Math.min(total, 60),
      ca1: Math.max(0, Math.min(total - 60, 10)),
      ca2: Math.max(0, Math.min(total - 70, 10)),
      classWork: Math.max(0, Math.min(total - 80, 10)),
      project: Math.max(0, Math.min(total - 90, 10)),
    },
  });

const card = (student, preview) =>
  request(app)
    .get(`/results/report-card/${student._id}`)
    .query({ term: TERM, academicYear: YEAR, ...(preview && { preview }) });

beforeAll(db.connect);
afterAll(db.close);

beforeEach(async () => {
  await db.clear();
  jss2 = await Class.create({ name: 'JSS 2', level: 'JSS' });
  admin = await User.create({
    firstName: 'Head',
    lastName: 'Admin',
    email: 'admin@school.ng',
    password: 'password123',
    role: 'Admin',
  });
  teacher = await User.create({
    firstName: 'Form',
    lastName: 'Teacher',
    email: 'form@school.ng',
    password: 'password123',
    role: 'Teacher',
    teacherProfile: { classTeacherOf: jss2._id },
  });
  maths = await Subject.create({ name: 'Mathematics', code: 'MTH' });
  english = await Subject.create({ name: 'English', code: 'ENG' });
  ada = await User.create({
    firstName: 'Ada',
    lastName: 'Pupil',
    password: 'password123',
    role: 'Student',
    studentProfile: { class: jss2._id },
  });
  bayo = await User.create({
    firstName: 'Bayo',
    lastName: 'Pupil',
    password: 'password123',
    role: 'Student',
    studentProfile: { class: jss2._id },
  });
});

describe('a term with nothing published yet', () => {
  beforeEach(async () => {
    await file(ada, maths, 90, false);
    await file(ada, english, 70, false);
    await file(bayo, maths, 60, false);
  });

  it('shows the admin a preview, ranked against the other drafts', async () => {
    actingUser = admin;

    const res = await card(ada, 'true');

    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ preview: true, draftCount: 2 });
    expect(res.body.data.results).toHaveLength(2);
    expect(res.body.data.summary).toMatchObject({
      average: 80,
      overallPosition: 1,
      totalStudentsInClass: 2,
    });
  });

  it('is still unpublished to the admin without the preview flag', async () => {
    actingUser = admin;
    expect((await card(ada)).status).toBe(404);
  });

  it('never shows a draft to a teacher, even the form teacher', async () => {
    actingUser = teacher;
    expect((await card(ada, 'true')).status).toBe(404);
  });

  it('never shows a draft to the student', async () => {
    actingUser = ada;
    expect((await card(ada, 'true')).status).toBe(404);
  });
});

describe('a term partly published', () => {
  beforeEach(async () => {
    await file(ada, maths, 90, true);
    await file(ada, english, 70, false);
  });

  it('gives the student only the published subject', async () => {
    actingUser = ada;

    const res = await card(ada, 'true');

    expect(res.status).toBe(200);
    expect(res.body.data.preview).toBe(false);
    expect(res.body.data.results.map((r) => r.subject.name)).toEqual([
      'Mathematics',
    ]);
  });

  it('gives the admin both, and counts the draft', async () => {
    actingUser = admin;

    const res = await card(ada, 'true');

    expect(res.body.data.results).toHaveLength(2);
    expect(res.body.data.draftCount).toBe(1);
    expect(
      res.body.data.results.find((r) => r.subject.name === 'English')
        .isPublished,
    ).toBe(false);
  });

  it('refuses a malformed preview flag', async () => {
    // The validator is not mounted here; the controller treats anything but
    // "true" as no preview.
    actingUser = admin;
    const res = await card(ada, 'yes');
    expect(res.body.data.preview).toBe(false);
  });
});

describe('class standings', () => {
  beforeEach(async () => {
    await file(ada, maths, 90, true);
    await file(bayo, maths, 60, false);
  });

  const standings = (preview) =>
    request(app)
      .get(`/results/class/${jss2._id}/summary`)
      .query({ term: TERM, academicYear: YEAR, ...(preview && { preview }) });

  it('count published results only by default', async () => {
    actingUser = admin;
    const res = await standings();
    expect(res.body.data.students).toHaveLength(1);
  });

  it('include drafts on preview', async () => {
    actingUser = admin;
    const res = await standings('true');
    expect(res.body.data.students).toHaveLength(2);
    expect(res.body.data.highestAverage).toBe(90);
    expect(res.body.data.lowestAverage).toBe(60);
  });
});
