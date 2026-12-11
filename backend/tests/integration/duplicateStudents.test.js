/**
 * The same child enrolled twice.
 *
 * A school reported that withheld results were still visible, that a
 * deactivated student could still sign in, and that duplicate names would not
 * delete. Through the real server the first two work. What explains all three
 * is two accounts for one child: the office set the switch on one copy while
 * the family used the other, and a copy with a marked register has records,
 * so it cannot be deleted.
 *
 * The student form made those copies (a student with no email has nothing
 * unique to collide on), so it now refuses a name already in the class, as the
 * CSV import does. `pnpm find:duplicate-students` lists the ones made before.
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
const Attendance = require('../../src/models/Attendance');
const validate = require('../../src/middleware/validate');
const errorHandler = require('../../src/middleware/errorHandler');
const { registerRules } = require('../../src/validators/authValidators');
const { register } = require('../../src/controllers/authController');
const {
  duplicateGroups,
  report,
} = require('../../src/utils/findDuplicateStudents');

let admin;
let jss1;
let jss2;

const app = express();
app.use(express.json());
app.use((req, res, next) => {
  req.user = admin;
  next();
});
app.post('/auth/register', validate(registerRules), register);
app.use(errorHandler);

const addStudent = (firstName, lastName, classId) =>
  request(app)
    .post('/auth/register')
    .send({
      firstName,
      lastName,
      password: 'password123',
      role: 'Student',
      studentProfile: { class: String(classId) },
    });

beforeAll(db.connect);
afterAll(db.close);

beforeEach(async () => {
  await db.clear();
  admin = await User.create({
    firstName: 'Ada',
    lastName: 'Admin',
    email: 'admin@school.ng',
    password: 'password123',
    role: 'Admin',
  });
  jss1 = await Class.create({ name: 'JSS 1', level: 'JSS' });
  jss2 = await Class.create({ name: 'JSS 2', level: 'JSS' });
});

describe('adding a student on the form', () => {
  it('refuses a name already in that class, whatever the case or spacing', async () => {
    const first = await addStudent('Chidi', 'Okafor', jss1._id);
    expect(first.status).toBe(201);
    const number = first.body.data.user.studentProfile.admissionNumber;

    const again = await addStudent(' chidi ', 'OKAFOR', jss1._id);
    expect(again.status).toBe(409);
    expect(again.body.message).toContain(number);
    expect(again.body.message).toMatch(/edit that student/i);
    expect(await User.countDocuments({ role: 'Student' })).toBe(1);
  });

  it('says to activate the existing account when that copy is deactivated', async () => {
    await addStudent('Chidi', 'Okafor', jss1._id);
    await User.updateOne({ role: 'Student' }, { isActive: false });

    const again = await addStudent('Chidi', 'Okafor', jss1._id);
    expect(again.status).toBe(409);
    expect(again.body.message).toMatch(/deactivated.*activate that account/i);
  });

  it('allows the same name in another class', async () => {
    await addStudent('Chidi', 'Okafor', jss1._id);
    const other = await addStudent('Chidi', 'Okafor', jss2._id);
    expect(other.status).toBe(201);
  });
});

describe('finding the duplicates already made', () => {
  it('groups accounts by name, ignoring case and spacing', () => {
    const groups = duplicateGroups([
      {
        _id: 1,
        firstName: 'Chidi',
        lastName: 'Okafor',
        studentProfile: { class: 'a' },
      },
      {
        _id: 2,
        firstName: 'chidi ',
        lastName: 'OKAFOR',
        studentProfile: { class: 'a' },
      },
      {
        _id: 3,
        firstName: 'Amaka',
        lastName: 'Eze',
        studentProfile: { class: 'a' },
      },
      {
        _id: 4,
        firstName: 'Tunde',
        lastName: 'Bello',
        studentProfile: { class: 'a' },
      },
      {
        _id: 5,
        firstName: 'Tunde',
        lastName: 'Bello',
        studentProfile: { class: 'b' },
      },
    ]);

    expect(groups.map((g) => [g.name, g.copies.length, g.sameClass])).toEqual([
      ['Chidi Okafor', 2, true],
      ['Tunde Bello', 2, false],
    ]);
  });

  it('shows which copy is deactivated, which is used, and which holds records', async () => {
    // Made directly, as the form now refuses the second.
    const make = (extra) =>
      User.create({
        firstName: 'Chidi',
        lastName: 'Okafor',
        password: 'password123',
        role: 'Student',
        studentProfile: { class: jss1._id },
        ...extra,
      });
    const used = await make({ lastLogin: new Date('2026-12-01') });
    const copy = await make({ isActive: false });
    await Attendance.create({
      student: copy._id,
      class: jss1._id,
      date: new Date('2026-11-02'),
      status: 'Present',
      term: 'First Term',
      academicYear: '2026/2027',
      markedBy: admin._id,
    });
    await User.create({
      firstName: 'Mama',
      lastName: 'Okafor',
      email: 'mama@school.ng',
      password: 'password123',
      role: 'Parent',
      parentProfile: { children: [used._id, copy._id] },
    });

    const text = (await report()).join('\n');

    expect(text).toMatch(/names with more than one account: 1/);
    const usedLine = text
      .split('\n')
      .find((l) => l.includes(used.studentProfile.admissionNumber));
    const copyLine = text
      .split('\n')
      .find((l) => l.includes(copy.studentProfile.admissionNumber));
    expect(usedLine).toMatch(/active · .*last sign-in 2026-12-01/);
    expect(copyLine).toMatch(/DEACTIVATED .*last sign-in never/);
    expect(text).toMatch(/records: 1 attendance/);
    expect(text).toMatch(/records: none \(can be deleted\)/);
    expect(text).toMatch(/parents: mama@school\.ng/);
  });
});
