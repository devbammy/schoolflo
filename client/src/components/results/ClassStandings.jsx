import { useEffect, useState } from 'react';
import { Download, Trophy } from 'lucide-react';
import { resultService } from '../../services/api';
import { gradeColor } from '../../utils/grading';
import { downloadPdf } from '../../utils/downloadCertificate';

/**
 * A class's standings for a term, for the admin: every student's average and
 * position with the highest, lowest and class average, for one arm or for the
 * whole class together.
 *
 * Report cards compare a student with their own arm. This view adds the whole
 * class, as the school asked, so the office can see both. Unpublished scores
 * are included by default, so the admin can check the standings before
 * publishing; switched off, it shows only what families can see.
 */
export default function ClassStandings({
  classId,
  classLabel = '',
  term,
  academicYear,
  sections = [],
}) {
  const [scope, setScope] = useState('');
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [withDrafts, setWithDrafts] = useState(true);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => setScope(''), [classId]);

  useEffect(() => {
    if (!classId) return;
    let live = true;
    setLoading(true);
    resultService
      .getClassSummary(classId, {
        term,
        academicYear,
        section: scope || undefined,
        preview: withDrafts ? 'true' : undefined,
      })
      .then((res) => live && setData(res.data.data))
      .catch(() => live && setData(null))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [classId, term, academicYear, scope, withDrafts]);

  // Every card in the arm or class shown, as one PDF for the office to print.
  // It follows this panel's own choices: the arm picked, and with unpublished
  // scores only when they are included here, in which case every card that
  // carries one is stamped PREVIEW.
  const downloadCards = async () => {
    setDownloading(true);
    await downloadPdf(
      () =>
        resultService.downloadClassReportCards(classId, {
          term,
          academicYear,
          section: scope || undefined,
          preview: withDrafts ? 'true' : undefined,
        }),
      [
        classLabel,
        scope,
        term,
        String(academicYear || '').replace('/', '-'),
        withDrafts ? 'preview' : 'report cards',
      ]
        .filter(Boolean)
        .join(' '),
      { loading: 'Preparing the report cards…' },
    );
    setDownloading(false);
  };

  const choices = [
    { value: '', label: 'Whole class' },
    ...sections.map((s) => ({ value: s.name, label: `Arm ${s.name}` })),
  ];

  const tile = (label, value) => (
    <div
      style={{
        padding: '10px 14px',
        border: '1px solid var(--clr-border)',
        borderRadius: 'var(--radius-md)',
        minWidth: 0,
      }}
    >
      <div style={{ fontSize: '0.75rem', color: 'var(--clr-text-3)' }}>
        {label}
      </div>
      <div
        style={{ fontWeight: 700, fontSize: '1.125rem', whiteSpace: 'nowrap' }}
      >
        {value ?? '—'}
      </div>
    </div>
  );

  return (
    <div className="card" style={{ marginBottom: 24 }}>
      <div className="card__header" style={{ flexWrap: 'wrap', gap: 10 }}>
        <span
          className="card__title"
          style={{ display: 'flex', alignItems: 'center', gap: 8 }}
        >
          <Trophy size={16} /> Class standings · {term}
        </span>
        <label
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            fontSize: '0.8125rem',
            color: 'var(--clr-text-2)',
            margin: 0,
          }}
        >
          <input
            type="checkbox"
            checked={withDrafts}
            onChange={(e) => setWithDrafts(e.target.checked)}
          />
          Include unpublished scores
        </label>
        <button
          type="button"
          className="btn btn--sm btn--secondary"
          onClick={downloadCards}
          disabled={downloading || loading || !data?.students?.length}
          title={
            withDrafts
              ? 'Cards with unpublished scores are stamped PREVIEW'
              : 'Published results only'
          }
        >
          <Download size={14} />
          {downloading ? 'Preparing…' : 'Download report cards (PDF)'}
        </button>
        {choices.length > 1 && (
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {choices.map((c) => (
              <button
                key={c.value || 'all'}
                type="button"
                className={`btn btn--sm ${scope === c.value ? 'btn--primary' : 'btn--secondary'}`}
                onClick={() => setScope(c.value)}
              >
                {c.label}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="card__body">
        {loading ? (
          <div style={{ textAlign: 'center', padding: 20 }}>
            <span className="spinner" />
          </div>
        ) : !data?.students?.length ? (
          <p style={{ margin: 0, color: 'var(--clr-text-3)' }}>
            No {withDrafts ? '' : 'published '}results for{' '}
            {scope ? `arm ${scope}` : 'this class'} in {term} {academicYear}.
          </p>
        ) : (
          <>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns:
                  'repeat(auto-fit, minmax(min(140px, 100%), 1fr))',
                gap: 10,
                marginBottom: 16,
              }}
            >
              {tile('Learners', data.learners)}
              {tile('Highest average', data.highestAverage?.toFixed(2))}
              {tile('Lowest average', data.lowestAverage?.toFixed(2))}
              {tile('Class average', data.classAverage?.toFixed(2))}
            </div>
            <div
              className="table-wrapper"
              style={{ maxHeight: 360, overflowY: 'auto' }}
            >
              <table className="table">
                <thead>
                  <tr>
                    <th style={{ width: 64 }}>Pos.</th>
                    <th>Student</th>
                    <th>Arm</th>
                    <th style={{ textAlign: 'right' }}>Obtained</th>
                    <th style={{ textAlign: 'right' }}>Average</th>
                    <th>Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.studentId}>
                      <td style={{ fontWeight: 600 }}>{s.position}</td>
                      <td>
                        {s.firstName} {s.lastName}
                        <div
                          style={{
                            fontSize: '0.75rem',
                            color: 'var(--clr-text-3)',
                          }}
                        >
                          {s.admissionNumber}
                        </div>
                      </td>
                      <td>{s.section || '—'}</td>
                      <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                        {s.obtainedScore.toFixed(2)} / {s.subjects * 100}
                      </td>
                      <td style={{ textAlign: 'right' }}>
                        {s.average.toFixed(2)}
                      </td>
                      <td
                        style={{ color: gradeColor(s.grade), fontWeight: 600 }}
                      >
                        {s.grade}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
