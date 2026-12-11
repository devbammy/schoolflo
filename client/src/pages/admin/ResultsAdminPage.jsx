import React, { useEffect, useState, useCallback } from 'react';
import { BarChart3, CheckCircle, Eye, RefreshCw } from 'lucide-react';
import {
  resultService,
  classService,
  subjectService,
  userService,
} from '../../services/api';
import Modal from '../../components/common/Modal';
import toast from 'react-hot-toast';
import {
  generateAcademicYearOptions,
  getCurrentAcademicYear,
} from '../../utils/academicYear';
import {
  SCORE_COMPONENTS,
  SCORE_CAPS,
  EMPTY_SCORES,
  CA_MAX,
  caTotal,
  scoreTotal,
} from '../../utils/scoreComponents';

import useFeatureStore from '../../store/featureStore';
import ClassStandings from '../../components/results/ClassStandings';
import RemoveScoreButton from '../../components/results/RemoveScoreButton';
import RemoveSubjectScoresButton from '../../components/results/RemoveSubjectScoresButton';
import PrintableReportCard from '../../components/results/PrintableReportCard';
import {
  gradeFor,
  hasScoreEntry,
  scaleForLevel,
  gradeColor,
  subjectTakenIn,
} from '../../utils/grading';

const TERMS = ['First Term', 'Second Term', 'Third Term'];

// The student column stays put while the subject columns scroll under it.
const STICKY_CELL = {
  position: 'sticky',
  left: 0,
  zIndex: 1,
  background: 'var(--clr-surface)',
};

export default function ResultsAdminPage() {
  const gradeScales = useFeatureStore((s) => s.gradeScales);

  const [classes, setClasses] = useState([]);
  const [subjects, setSubjects] = useState([]);
  const [students, setStudents] = useState([]);
  const [results, setResults] = useState([]);
  const [scores, setScores] = useState({});
  // The grade preview uses the selected class's scale (primary or college).
  const gradeOf = (score) =>
    gradeFor(
      score,
      scaleForLevel(
        classes.find((c) => c._id === filters.class)?.level,
        gradeScales,
      ),
    );
  const [filters, setFilters] = useState({
    class: '',
    subject: '',
    term: 'First Term',
    academicYear: getCurrentAcademicYear(),
  });
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [modal, setModal] = useState(null); // 'reportCard'
  const [reportCard, setReportCard] = useState(null);
  const [reportStudent, setReportStudent] = useState(null);
  // The quick summary, or the school's own card exactly as it will print.
  const [cardView, setCardView] = useState('summary');

  useEffect(() => {
    Promise.all([classService.getAll(), subjectService.getAll()]).then(
      ([c, s]) => {
        setClasses(c.data.data.classes || []);
        setSubjects(s.data.data.subjects || []);
      },
    );
  }, []);

  const loadData = useCallback(async () => {
    if (!filters.class) return;
    setLoading(true);
    try {
      const [studRes, resRes] = await Promise.all([
        userService.getByClass(filters.class),
        resultService.getClassResults(filters.class, {
          term: filters.term,
          academicYear: filters.academicYear,
          subject: filters.subject || undefined,
        }),
      ]);
      const studs = studRes.data.data.students || [];
      setStudents(studs);

      const resMap = {};
      const scMap = {};
      (resRes.data.data?.results || []).forEach((r) => {
        const sid = r.student?._id || r.student;
        if (!resMap[sid]) resMap[sid] = {};
        const subId = r.subject?._id || r.subject;
        resMap[sid][subId] = r;
        if (!scMap[sid]) scMap[sid] = {};
        scMap[sid][subId] = { ...r.scores };
      });
      setResults(resMap);
      setScores(scMap);
    } catch {
      toast.error('Failed to load results');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const setScore = (studentId, subjectId, field, val) => {
    const cap = SCORE_CAPS[field];
    const num = Math.min(cap, Math.max(0, Number(val) || 0));
    setScores((prev) => ({
      ...prev,
      [studentId]: {
        ...(prev[studentId] || {}),
        [subjectId]: { ...(prev[studentId]?.[subjectId] || {}), [field]: num },
      },
    }));
  };

  const calcTotal = (studentId, subjectId) =>
    scoreTotal(scores[studentId]?.[subjectId]);

  const handleBulkSave = async () => {
    if (!filters.class || !filters.subject)
      return toast.error('Select a class AND subject to save');
    setSaving(true);
    try {
      // Only students with a score in this subject; see utils/grading.js.
      const payload = students
        .filter((s) => hasScoreEntry(scores[s._id]?.[filters.subject]))
        .map((s) => ({
          student: s._id,
          scores: { ...EMPTY_SCORES, ...scores[s._id]?.[filters.subject] },
        }));
      if (!payload.length) {
        setSaving(false);
        return toast.error('Enter at least one score to save');
      }
      await resultService.bulkUpsert({
        class: filters.class,
        subject: filters.subject,
        term: filters.term,
        academicYear: filters.academicYear,
        results: payload,
      });
      toast.success(`${payload.length} results saved`);
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handlePublish = async () => {
    if (!filters.class) return toast.error('Select a class first');
    if (
      !window.confirm(
        'Publish all results for this class? Students and parents will be notified via email.',
      )
    )
      return;
    setPublishing(true);
    try {
      const res = await resultService.publish({
        class: filters.class,
        term: filters.term,
        academicYear: filters.academicYear,
      });
      toast.success(res.data.message || 'Results published');
      loadData();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Publish failed');
    } finally {
      setPublishing(false);
    }
  };

  // The admin previews the card before publishing: drafts are included, and
  // the card says so. It used to ask for published results only, so the one
  // person who decides when to publish could not see what they were about to
  // release.
  const viewReportCard = async (student) => {
    try {
      const res = await resultService.getReportCard(student._id, {
        term: filters.term,
        academicYear: filters.academicYear,
        preview: 'true',
      });
      setReportCard(res.data.data);
      setReportStudent(student);
      setCardView('summary');
      setModal('reportCard');
    } catch (err) {
      toast.error(
        err.response?.data?.message ||
          'No scores entered for this student this term',
      );
    }
  };

  // The overview's columns: every subject assigned to the class AND every
  // subject anyone has filed a score in. It used to be the assigned ones only,
  // cut to the first six, so a class with eleven subjects showed six and an
  // admin could not see (to check before publishing) the scores a teacher had
  // entered in the rest. A class owner may enter any subject, assigned or not
  // (canEnterScores), so "assigned" was never the whole picture.
  const scoredSubjectIds = new Set();
  const scoredSubjectInfo = {};
  Object.values(results).forEach((bySubject) =>
    Object.entries(bySubject).forEach(([subId, r]) => {
      scoredSubjectIds.add(subId);
      if (r.subject?._id) scoredSubjectInfo[subId] = r.subject;
    }),
  );
  const activeSubjects = filters.subject
    ? subjects.filter((s) => s._id === filters.subject)
    : [
        // The subjects list is A to Z from the server, so this keeps that order.
        ...subjects.filter(
          (s) =>
            scoredSubjectIds.has(s._id) ||
            (s.classes || []).some((c) => (c._id || c) === filters.class),
        ),
        // A score in a subject since deactivated still belongs on the page.
        ...[...scoredSubjectIds]
          .filter((id) => !subjects.some((s) => s._id === id))
          .map((id) => ({ _id: id, ...scoredSubjectInfo[id] })),
      ];

  // The subject picker offers what the selected class takes, by the same rule
  // the server enforces on saving (teacherScope.subjectOfferedIn): the subject
  // lists the class, the class lists the subject, or the subject is assigned
  // nowhere yet. It used to offer every subject for every class, which is how
  // a CCA score came to be filed under Pre-Nursery and print on its cards.
  // A subject already holding scores here stays listed, flagged, so a stray
  // one can be opened and its scores removed.
  const selectedClass = classes.find((c) => c._id === filters.class);
  const offeredHere = (s) => subjectTakenIn(s, selectedClass);
  const subjectChoices = filters.class
    ? subjects.filter((s) => offeredHere(s) || scoredSubjectIds.has(s._id))
    : subjects;

  // Per subject: how many scores are in, and how many are still drafts.
  const subjectCounts = {};
  Object.values(results).forEach((bySubject) =>
    Object.entries(bySubject).forEach(([subId, r]) => {
      const c = (subjectCounts[subId] ||= { scored: 0, drafts: 0 });
      c.scored += 1;
      if (!r.isPublished) c.drafts += 1;
    }),
  );
  const draftTotal = Object.values(subjectCounts).reduce(
    (n, c) => n + c.drafts,
    0,
  );

  const publishedCount = students.filter((s) => {
    const r = results[s._id];
    if (!r) return false;
    return Object.values(r).some((res) => res.isPublished);
  }).length;

  const academicYears = generateAcademicYearOptions({
    count: 5,
  });

  return (
    <>
      <div className="page-header">
        <div>
          <h1 className="page-header__title">Results Management</h1>
          <p className="page-header__subtitle">
            Enter scores, compute positions, and publish report cards
          </p>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          {filters.class && (
            <>
              {filters.subject && (
                <button
                  className="btn btn--secondary"
                  onClick={handleBulkSave}
                  disabled={saving}
                >
                  <RefreshCw size={15} /> {saving ? 'Saving...' : 'Save Scores'}
                </button>
              )}
              <button
                className="btn btn--primary"
                onClick={handlePublish}
                disabled={publishing}
              >
                <CheckCircle size={15} />{' '}
                {publishing ? 'Publishing...' : 'Publish Results'}
              </button>
            </>
          )}
        </div>
      </div>

      {/* Filters */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div
          className="card__body"
          style={{
            display: 'grid',
            gridTemplateColumns:
              'repeat(auto-fill, minmax(min(160px, 100%), 1fr))',
            gap: 16,
          }}
        >
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Class *</label>
            <select
              className="form-control"
              value={filters.class}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  class: e.target.value,
                  subject: '',
                }))
              }
            >
              <option value="">Select class</option>
              {classes.map((c) => (
                <option key={c._id} value={c._id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Subject (optional)</label>
            <select
              className="form-control"
              value={filters.subject}
              onChange={(e) =>
                setFilters((f) => ({ ...f, subject: e.target.value }))
              }
            >
              <option value="">All Subjects</option>
              {subjectChoices.map((s) => (
                <option key={s._id} value={s._id}>
                  {s.name}
                  {filters.class && !offeredHere(s)
                    ? ' — not taken in this class'
                    : ''}
                </option>
              ))}
            </select>
            {/* The school asked how an admin enters a subject whose teacher
                has left or was never set up: this page is the answer, and it
                does not depend on any teacher being assigned. */}
            <small style={{ color: 'var(--clr-text-3)' }}>
              Pick a subject to enter its scores. Admins can enter any subject
              the class takes, with or without a teacher assigned.
            </small>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Term</label>
            <select
              className="form-control"
              value={filters.term}
              onChange={(e) =>
                setFilters((f) => ({ ...f, term: e.target.value }))
              }
            >
              {TERMS.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </div>
          <div className="form-group" style={{ marginBottom: 0 }}>
            <label>Academic Year</label>

            <select
              className="form-control"
              value={filters.academicYear}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  academicYear: e.target.value,
                }))
              }
            >
              {academicYears.map((year) => (
                <option key={year} value={year}>
                  {year}
                </option>
              ))}
            </select>
          </div>
        </div>
        {filters.class && students.length > 0 && (
          <div
            style={{
              padding: '8px 20px',
              borderTop: '1px solid var(--clr-border)',
              display: 'flex',
              gap: 20,
              fontSize: '0.875rem',
              color: 'var(--clr-text-3)',
            }}
          >
            <span>
              <strong style={{ color: 'var(--clr-text-1)' }}>
                {students.length}
              </strong>{' '}
              students
            </span>
            <span>
              <strong style={{ color: 'var(--clr-success)' }}>
                {publishedCount}
              </strong>{' '}
              with published results
            </span>
            <span style={{ color: 'var(--clr-text-3)' }}>
              Caps: 1st CA, 2nd CA, class work and project 10 each; exam 60
            </span>
          </div>
        )}
      </div>

      {/* Standings by arm or for the whole class, from published results. */}
      {filters.class && !filters.subject && (
        <ClassStandings
          classId={filters.class}
          classLabel={classes.find((c) => c._id === filters.class)?.name || ''}
          term={filters.term}
          academicYear={filters.academicYear}
          sections={
            classes.find((c) => c._id === filters.class)?.sections || []
          }
        />
      )}

      {/* Score Entry / Results Table */}
      {!filters.class ? (
        <div className="card">
          <div className="empty-state">
            <BarChart3 size={48} className="empty-state__icon" />
            <p className="empty-state__title">Select a class to view results</p>
          </div>
        </div>
      ) : loading ? (
        <div style={{ display: 'flex', justifyContent: 'center', padding: 60 }}>
          <div className="spinner" />
        </div>
      ) : filters.subject ? (
        /* Single-subject score entry */
        <div className="card">
          <div className="card__header">
            <span className="card__title">
              Score Entry —{' '}
              {subjects.find((s) => s._id === filters.subject)?.name}
            </span>
            <span
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                flexWrap: 'wrap',
                fontSize: '0.875rem',
                color: 'var(--clr-text-3)',
              }}
            >
              {filters.term} • {filters.academicYear}
              <RemoveSubjectScoresButton
                filters={filters}
                className={selectedClass?.name}
                subjectName={
                  subjects.find((s) => s._id === filters.subject)?.name
                }
                count={subjectCounts[filters.subject]?.scored || 0}
                publishedCount={
                  (subjectCounts[filters.subject]?.scored || 0) -
                  (subjectCounts[filters.subject]?.drafts || 0)
                }
                onRemoved={() => {
                  // Every row's score in this subject, boxes included, or the
                  // next save would file them all again.
                  const drop = (prev) =>
                    Object.fromEntries(
                      Object.entries(prev).map(([sid, bySubject]) => {
                        const rest = { ...bySubject };
                        delete rest[filters.subject];
                        return [sid, rest];
                      }),
                    );
                  setResults(drop);
                  setScores(drop);
                }}
                onReload={loadData}
              />
            </span>
          </div>
          <div
            className="table-wrapper"
            style={{ border: 'none', borderRadius: 0 }}
          >
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Student</th>
                  {SCORE_COMPONENTS.map(({ key, label, max }) => (
                    <th key={key} style={{ textAlign: 'center' }}>
                      {label} /{max}
                    </th>
                  ))}
                  <th style={{ textAlign: 'center' }}>Total</th>
                  <th style={{ textAlign: 'center' }}>Grade</th>
                  <th>Published</th>
                  <th aria-label="Remove" />
                </tr>
              </thead>
              <tbody>
                {students.map((s, i) => {
                  const total = calcTotal(s._id, filters.subject);
                  const g = gradeOf(total);
                  const isPublished =
                    results[s._id]?.[filters.subject]?.isPublished;
                  return (
                    <tr key={s._id}>
                      <td style={{ color: 'var(--clr-text-3)' }}>{i + 1}</td>
                      <td>
                        <div style={{ fontWeight: 600 }}>
                          {s.firstName} {s.lastName}
                        </div>
                        <div
                          style={{
                            fontSize: '0.8rem',
                            color: 'var(--clr-text-3)',
                          }}
                        >
                          {s.studentProfile?.admissionNumber}
                        </div>
                      </td>
                      {SCORE_COMPONENTS.map(({ key: field }) => (
                        <td
                          key={field}
                          style={{ textAlign: 'center', padding: '8px 4px' }}
                        >
                          <input
                            type="number"
                            min={0}
                            step={0.01}
                            max={SCORE_CAPS[field]}
                            className="form-control"
                            style={{
                              width: 60,
                              textAlign: 'center',
                              padding: '6px 8px',
                              margin: '0 auto',
                            }}
                            value={
                              scores[s._id]?.[filters.subject]?.[field] ?? ''
                            }
                            onChange={(e) =>
                              setScore(
                                s._id,
                                filters.subject,
                                field,
                                e.target.value,
                              )
                            }
                          />
                        </td>
                      ))}
                      <td
                        style={{
                          textAlign: 'center',
                          fontFamily: 'var(--font-display)',
                          fontWeight: 700,
                          fontSize: '1.0625rem',
                        }}
                      >
                        {total}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <span className={`grade grade-${g}`}>{g}</span>
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        {isPublished ? (
                          <CheckCircle size={16} color="#10B981" />
                        ) : (
                          <span
                            style={{
                              color: 'var(--clr-text-3)',
                              fontSize: '0.8rem',
                            }}
                          >
                            Draft
                          </span>
                        )}
                      </td>
                      <td style={{ textAlign: 'center' }}>
                        <RemoveScoreButton
                          result={results[s._id]?.[filters.subject]}
                          studentName={`${s.firstName} ${s.lastName}`}
                          subjectName={
                            subjects.find((x) => x._id === filters.subject)
                              ?.name
                          }
                          onRemoved={() => {
                            // This row only, so unsaved scores typed in other
                            // rows survive. The boxes are cleared too, or the
                            // next save would file the removed score again.
                            const drop = (prev) => {
                              const mine = { ...(prev[s._id] || {}) };
                              delete mine[filters.subject];
                              return { ...prev, [s._id]: mine };
                            };
                            setResults(drop);
                            setScores(drop);
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
        /* All-subjects overview per student */
        <div className="card">
          <div className="card__header">
            <span className="card__title">
              Results Overview —{' '}
              {classes.find((c) => c._id === filters.class)?.name}
            </span>
            <span style={{ fontSize: '0.875rem', color: 'var(--clr-text-3)' }}>
              {scoredSubjectIds.size} subject
              {scoredSubjectIds.size === 1 ? '' : 's'} with scores
              {draftTotal > 0
                ? ` · ${draftTotal} score${draftTotal === 1 ? '' : 's'} not yet published`
                : ''}
              {' · '}select a subject above to enter scores
            </span>
          </div>
          <div
            className="table-wrapper"
            style={{ border: 'none', borderRadius: 0 }}
          >
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  {/* Pinned, so the name stays in view while a class with a
                      dozen subjects scrolls sideways. */}
                  <th style={STICKY_CELL}>Student</th>
                  {activeSubjects.map((s) => {
                    const c = subjectCounts[s._id];
                    return (
                      <th
                        key={s._id}
                        title={s.name}
                        style={{ textAlign: 'center', minWidth: 80 }}
                      >
                        {s.code || s.name}
                        <div
                          style={{
                            fontSize: '0.7rem',
                            fontWeight: 400,
                            whiteSpace: 'nowrap',
                            color: c?.drafts
                              ? 'var(--clr-warning)'
                              : 'var(--clr-text-3)',
                          }}
                        >
                          {!c
                            ? 'no scores'
                            : c.drafts
                              ? `${c.drafts} draft`
                              : `${c.scored} published`}
                        </div>
                      </th>
                    );
                  })}
                  <th style={{ textAlign: 'center' }}>Avg</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {students.map((st, i) => {
                  const studentResults = results[st._id] || {};
                  const scores = Object.values(studentResults).map(
                    (r) => r.totalScore || 0,
                  );
                  const avg = scores.length
                    ? (
                        scores.reduce((a, b) => a + b, 0) / scores.length
                      ).toFixed(1)
                    : '—';
                  const anyPublished = Object.values(studentResults).some(
                    (r) => r.isPublished,
                  );
                  // Judged on the scores this student has, not on every column:
                  // a student who does not take French is not "Partial" for it.
                  const own = Object.values(studentResults);
                  const allPublished =
                    own.length > 0 && own.every((r) => r.isPublished);
                  return (
                    <tr key={st._id}>
                      <td style={{ color: 'var(--clr-text-3)' }}>{i + 1}</td>
                      <td style={STICKY_CELL}>
                        <div style={{ fontWeight: 600 }}>
                          {st.firstName} {st.lastName}
                        </div>
                        <div
                          style={{
                            fontSize: '0.8rem',
                            color: 'var(--clr-text-3)',
                          }}
                        >
                          {st.studentProfile?.admissionNumber}
                        </div>
                      </td>
                      {activeSubjects.map((sub) => {
                        const r = studentResults[sub._id];
                        const g = r ? gradeOf(r.totalScore) : null;
                        return (
                          <td key={sub._id} style={{ textAlign: 'center' }}>
                            {r ? (
                              <div
                                style={{
                                  display: 'flex',
                                  flexDirection: 'column',
                                  alignItems: 'center',
                                  gap: 2,
                                }}
                              >
                                <span
                                  style={{
                                    fontWeight: 700,
                                    fontFamily: 'var(--font-display)',
                                    fontSize: '0.9rem',
                                  }}
                                >
                                  {r.totalScore}
                                </span>
                                <span
                                  className={`grade grade-${g}`}
                                  style={{
                                    width: 24,
                                    height: 24,
                                    fontSize: '0.7rem',
                                  }}
                                >
                                  {g}
                                </span>
                              </div>
                            ) : (
                              <span
                                style={{
                                  color: 'var(--clr-text-3)',
                                  fontSize: '0.8rem',
                                }}
                              >
                                —
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td
                        style={{
                          textAlign: 'center',
                          fontFamily: 'var(--font-display)',
                          fontWeight: 700,
                          color:
                            avg !== '—'
                              ? gradeColor(gradeOf(parseFloat(avg)))
                              : 'var(--clr-text-3)',
                        }}
                      >
                        {avg}
                      </td>
                      <td>
                        <span
                          className={`badge badge--${allPublished ? 'success' : anyPublished ? 'warning' : 'neutral'}`}
                        >
                          {allPublished
                            ? 'Published'
                            : anyPublished
                              ? 'Partial'
                              : own.length
                                ? 'Draft'
                                : 'No scores'}
                        </span>
                      </td>
                      <td>
                        <button
                          className="btn btn--ghost btn--sm btn--icon"
                          onClick={() => viewReportCard(st)}
                          title="View Report Card"
                        >
                          <Eye size={14} />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Report Card Modal */}
      <Modal
        open={modal === 'reportCard'}
        onClose={() => setModal(null)}
        title={`${reportCard?.draftCount ? 'Preview: ' : ''}Report Card — ${reportStudent?.firstName} ${reportStudent?.lastName}`}
        maxWidth={cardView === 'full' ? 900 : 700}
        footer={
          <button className="btn btn--secondary" onClick={() => setModal(null)}>
            Close
          </button>
        }
      >
        {reportCard && (
          <div>
            {reportCard.draftCount > 0 && (
              <div
                role="status"
                style={{
                  padding: '10px 14px',
                  marginBottom: 14,
                  borderRadius: 'var(--radius-md)',
                  background: 'rgba(245, 158, 11, 0.12)',
                  borderLeft: '4px solid var(--clr-warning)',
                  color: 'var(--clr-text)',
                  fontSize: '0.875rem',
                }}
              >
                <strong>Preview, not published.</strong> {reportCard.draftCount}{' '}
                of {reportCard.results?.length} score
                {reportCard.results?.length === 1 ? '' : 's'} on this card{' '}
                {reportCard.draftCount === 1 ? 'is a draft' : 'are drafts'}. The
                student and parents see none of them until you publish, and the
                position and averages may change as other scores come in.
              </div>
            )}
            <div
              style={{
                display: 'flex',
                gap: 6,
                flexWrap: 'wrap',
                marginBottom: 14,
              }}
            >
              {[
                ['summary', 'Summary'],
                ['full', 'Full card'],
              ].map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  className={`btn btn--sm ${cardView === value ? 'btn--primary' : 'btn--secondary'}`}
                  onClick={() => setCardView(value)}
                >
                  {label}
                </button>
              ))}
            </div>
            {cardView === 'full' ? (
              <PrintableReportCard
                card={reportCard}
                term={filters.term}
                academicYear={filters.academicYear}
              />
            ) : (
              <>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns:
                      'repeat(auto-fit, minmax(min(120px, 100%), 1fr))',
                    gap: 12,
                    marginBottom: 20,
                  }}
                >
                  {[
                    {
                      l: 'Average',
                      v: `${reportCard.summary?.average}%`,
                      c: gradeColor(reportCard.summary?.grade),
                    },
                    {
                      l: 'Grade',
                      v: reportCard.summary?.grade,
                      c: gradeColor(reportCard.summary?.grade),
                    },
                    {
                      l: 'GPA',
                      v: reportCard.summary?.gpa?.toFixed(2),
                      c: '#7C3AED',
                    },
                  ].map((item) => (
                    <div
                      key={item.l}
                      style={{
                        textAlign: 'center',
                        padding: 12,
                        background: 'var(--clr-bg)',
                        borderRadius: 'var(--radius-md)',
                        borderTop: `3px solid ${item.c}`,
                      }}
                    >
                      <div
                        style={{
                          fontSize: '0.75rem',
                          color: 'var(--clr-text-3)',
                          marginBottom: 4,
                        }}
                      >
                        {item.l}
                      </div>
                      <div
                        style={{
                          fontFamily: 'var(--font-display)',
                          fontWeight: 800,
                          fontSize: '1.25rem',
                          color: item.c,
                        }}
                      >
                        {item.v}
                      </div>
                    </div>
                  ))}
                </div>
                <div className="table-wrapper">
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Subject</th>
                        <th style={{ textAlign: 'center' }}>CA /{CA_MAX}</th>
                        <th style={{ textAlign: 'center' }}>Exam</th>
                        <th style={{ textAlign: 'center' }}>Total</th>
                        <th style={{ textAlign: 'center' }}>Grade</th>
                        <th
                          style={{ textAlign: 'center' }}
                          title="Position in the subject"
                        >
                          PST
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {(reportCard.results || []).map((r) => (
                        <tr key={r._id}>
                          <td style={{ fontWeight: 600 }}>
                            {r.subject?.name}
                            {r.isPublished === false && (
                              <span
                                className="badge badge--warning"
                                style={{ marginLeft: 6 }}
                              >
                                Draft
                              </span>
                            )}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            {caTotal(r.scores)}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            {r.scores?.exam || 0}
                          </td>
                          <td
                            style={{
                              textAlign: 'center',
                              fontWeight: 700,
                              fontFamily: 'var(--font-display)',
                            }}
                          >
                            {r.totalScore}
                          </td>
                          <td style={{ textAlign: 'center' }}>
                            <span className={`grade grade-${r.grade}`}>
                              {r.grade}
                            </span>
                          </td>
                          <td
                            style={{
                              textAlign: 'center',
                              fontWeight: 600,
                              color:
                                r.position <= 3
                                  ? 'var(--clr-accent)'
                                  : 'var(--clr-text-2)',
                            }}
                          >
                            {r.position || '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {/* Cumulative — present from Second Term onwards */}
                {reportCard.cumulative && (
                  <div style={{ marginTop: 20 }}>
                    <div
                      style={{
                        fontWeight: 700,
                        fontSize: '0.9rem',
                        marginBottom: 8,
                      }}
                    >
                      Cumulative — {reportCard.cumulative.terms.join(' + ')}
                      <span
                        style={{
                          fontWeight: 500,
                          color: 'var(--clr-text-3)',
                          marginLeft: 8,
                        }}
                      >
                        avg {reportCard.cumulative.summary.average}% (
                        {reportCard.cumulative.summary.grade})
                      </span>
                    </div>
                    <div className="table-wrapper">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>Subject</th>
                            {reportCard.cumulative.terms.map((t) => (
                              <th key={t} style={{ textAlign: 'center' }}>
                                {t.replace(' Term', '')}
                              </th>
                            ))}
                            <th style={{ textAlign: 'center' }}>Cum.</th>
                            <th style={{ textAlign: 'center' }}>Grade</th>
                          </tr>
                        </thead>
                        <tbody>
                          {reportCard.cumulative.subjects.map((entry) => (
                            <tr key={entry.subject?._id || entry.subject}>
                              <td style={{ fontWeight: 600 }}>
                                {entry.subject?.name}
                              </td>
                              {reportCard.cumulative.terms.map((t) => (
                                <td key={t} style={{ textAlign: 'center' }}>
                                  {entry.termScores[t] === undefined
                                    ? '—'
                                    : entry.termScores[t]}
                                </td>
                              ))}
                              <td
                                style={{
                                  textAlign: 'center',
                                  fontWeight: 700,
                                  fontFamily: 'var(--font-display)',
                                }}
                              >
                                {entry.cumulativeScore}
                              </td>
                              <td style={{ textAlign: 'center' }}>
                                <span className={`grade grade-${entry.grade}`}>
                                  {entry.grade}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
                {/* Written on the Behaviour & Comments page; say so when it
                    has not been, rather than print empty quotes. */}
                <div
                  style={{
                    marginTop: 16,
                    padding: 14,
                    background: 'var(--clr-bg)',
                    borderRadius: 'var(--radius-md)',
                    borderLeft: '4px solid var(--clr-primary)',
                    fontStyle: 'italic',
                    color: 'var(--clr-text-2)',
                    fontSize: '0.9rem',
                  }}
                >
                  {reportCard.summary?.principalComment
                    ? `"${reportCard.summary.principalComment}"`
                    : "No head's comment yet. Write it on the Behaviour & Comments page."}
                </div>
              </>
            )}
          </div>
        )}
      </Modal>
    </>
  );
}
