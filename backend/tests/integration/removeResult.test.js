/**
 * Removing a score filed for a student who does not take the subject. Before
 * this there was no way: emptying the boxes only skipped the row on save, so a
 * mistaken 0 stayed on the report card as an F for good.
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
const AuditLog = require('../../src/models/AuditLog');
const CATracker = require('../../src/models/CATracker');
const { Result } = require('../../src/models/Exam');
const errorHandler = require('../../src/middleware/errorHandler');
const caTrackingService = require('../../src/services/caTrackingService');
const { computeClassStatistics } = require('../../src/services/gradingService');
const { deleteResult } = require('../../src/controllers/resultController');

const YEAR = '2024/2025';
const TERM = 'First Term';

let actingUser;
const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.user = actingUser;
  next();
});
app.delete('/results/:id', deleteResult);
app.use(errorHandler);

let admin;
let formTeacher;
let otherTeacher;
let ss3;
let french;
let maths;
let pupils;

const file = (student, subject, total, isPublished = false) =>
  Result.create({
    student: student._id,
    class: ss3._id,
    subject: subject._id,
    term: TERM,
    academicYear: YEAR,
    isPublished,
    scores: {
      exam: Math.min(total, 60),
      ca1: Math.max(0, Math.min(total - 60, 10)),
      ca2: Math.max(0, Math.min(total - 70, 10)),
    },
  });

const remove = (result) => request(app).delete(`/results/${result._id}`);

beforeAll(db.connect);
afterAll(db.close);

beforeEach(async () => {
  await db.clear();
  admin = await User.create({
    firstName: 'Head',
    lastName: 'Admin',
    email: 'admin@school.ng',
    password: 'password123',
    role: 'Admin',
  });
  ss3 = await Class.create({ name: 'SS 3', level: 'SS' });
  formTeacher = await User.create({
    firstName: 'Form',
    lastName: 'Teacher',
    email: 'form@school.ng',
    password: 'password123',
    role: 'Teacher',
    teacherProfile: { classTeacherOf: ss3._id },
  });
  otherTeacher = await User.create({
    firstName: 'Other',
    lastName: 'Teacher',
    email: 'other@school.ng',
    password: 'password123',
    role: 'Teacher',
  });
  french = await Subject.create({ name: 'French', code: 'FRE' });
  maths = await Subject.create({ name: 'Mathematics', code: 'MTH' });
  pupils = [];
  for (const name of ['Ada', 'Bayo', 'Chi']) {
    pupils.push(
      await User.create({
        firstName: name,
        lastName: 'Pupil',
        password: 'password123',
        role: 'Student',
        studentProfile: { class: ss3._id },
      }),
    );
  }
});

describe('removing a draft score', () => {
  it('lets the form teacher remove it, and records who did', async () => {
    const mistake = await file(pupils[0], french, 0);
    actingUser = formTeacher;

    const res = await remove(mistake);

    expect(res.status).toBe(200);
    expect(await Result.exists({ _id: mistake._id })).toBeNull();
    const entry = await AuditLog.findOne({ action: 'result.delete' }).lean();
    expect(String(entry.subject)).toBe(String(pupils[0]._id));
    expect(entry.meta).toMatchObject({ term: TERM, wasPublished: false });
  });

  it('refuses a teacher who neither owns the class nor teaches the subject', async () => {
    const mistake = await file(pupils[0], french, 0);
    actingUser = otherTeacher;

    const res = await remove(mistake);

    expect(res.status).toBe(403);
    expect(await Result.exists({ _id: mistake._id })).toBeTruthy();
  });

  it('answers 404 for a score that is not there', async () => {
    const mistake = await file(pupils[0], french, 0);
    await Result.deleteOne({ _id: mistake._id });
    actingUser = admin;

    expect((await remove(mistake)).status).toBe(404);
  });
});

describe('removing a published score', () => {
  let mistake;

  beforeEach(async () => {
    // Ada was filed a 0 in French by mistake; Bayo and Chi take French.
    mistake = await file(pupils[0], french, 0, true);
    await file(pupils[1], french, 70, true);
    await file(pupils[2], french, 50, true);
    await file(pupils[0], maths, 80, true);
    await computeClassStatistics(ss3._id, TERM, YEAR);
    await caTrackingService.syncFromResults(pupils[0]._id, YEAR);
  });

  it('is locked to a teacher', async () => {
    actingUser = formTeacher;

    const res = await remove(mistake);

    expect(res.status).toBe(403);
    expect(await Result.exists({ _id: mistake._id })).toBeTruthy();
  });

  it('lets an admin remove it, and refreshes the subject figures', async () => {
    actingUser = admin;
    const before = await Result.findOne({
      student: pupils[2]._id,
      subject: french._id,
    }).lean();
    expect(before.classLowest).toBe(0);

    const res = await remove(mistake);

    expect(res.status).toBe(200);
    const after = await Result.findOne({
      student: pupils[2]._id,
      subject: french._id,
    }).lean();
    expect(after).toMatchObject({
      classLowest: 50,
      classHighest: 70,
      classAverage: 60,
      position: 2,
    });
  });

  it('takes the subject off the student CA tracker and leaves the rest', async () => {
    actingUser = admin;
    expect(await CATracker.countDocuments({ student: pupils[0]._id })).toBe(2);

    await remove(mistake);

    const left = await CATracker.find({ student: pupils[0]._id }).lean();
    expect(left.map((t) => String(t.subject))).toEqual([String(maths._id)]);
  });
});
