import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft } from 'lucide-react';
import toast from 'react-hot-toast';
import Modal from './Modal';
import { userService } from '../../services/api';

/**
 * Move students between arms of one class (JSS 1 A → JSS 1 B), several at a
 * time. The school asked for it as its own action: editing each child to change
 * their arm is how a re-balancing ends up half done.
 *
 * The class never changes here, so nothing filed against it (fees, results,
 * class history) moves. A moved child's report card compares them with their
 * new arm from then on.
 */

const sameArm = (a, b) =>
  String(a || '')
    .trim()
    .toLowerCase() ===
  String(b || '')
    .trim()
    .toLowerCase();

export default function MoveArmModal({
  open,
  onClose,
  classes,
  initialClass = '',
  initialSection = '',
  onMoved,
}) {
  const [classId, setClassId] = useState(initialClass);
  const [fromArm, setFromArm] = useState(initialSection);
  const [toArm, setToArm] = useState('');
  const [students, setStudents] = useState([]);
  const [chosen, setChosen] = useState(() => new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  // Start from whatever the page is filtered to, each time it opens.
  useEffect(() => {
    if (!open) return;
    setClassId(initialClass);
    setFromArm(initialSection);
    setToArm('');
    setChosen(new Set());
  }, [open, initialClass, initialSection]);

  useEffect(() => {
    if (!open || !classId) {
      setStudents([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    userService
      .getEvery({ role: 'Student', class: classId, isActive: 'true' })
      .then((list) => !cancelled && setStudents(list))
      .catch(() => !cancelled && toast.error('Could not load the class'))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [open, classId]);

  const arms = classes.find((c) => c._id === classId)?.sections || [];
  const shown = useMemo(
    () =>
      students.filter(
        (s) => !fromArm || sameArm(s.studentProfile?.section, fromArm),
      ),
    [students, fromArm],
  );
  const allShownChosen =
    shown.length > 0 && shown.every((s) => chosen.has(s._id));

  const toggle = (id) =>
    setChosen((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleAll = () =>
    setChosen((prev) => {
      const next = new Set(prev);
      shown.forEach((s) =>
        allShownChosen ? next.delete(s._id) : next.add(s._id),
      );
      return next;
    });

  const move = async () => {
    setSaving(true);
    try {
      const { data } = await userService.moveSection({
        class: classId,
        section: toArm,
        students: [...chosen],
      });
      toast.success(data.message);
      onMoved?.();
      onClose();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not move them');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Move students to another arm"
      maxWidth={620}
      footer={
        <>
          <button className="btn btn--secondary" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn--primary"
            onClick={move}
            disabled={saving || !toArm || chosen.size === 0}
          >
            <ArrowRightLeft size={14} />{' '}
            {saving
              ? 'Moving…'
              : `Move ${chosen.size || ''} to ${toArm ? `arm ${toArm}` : '…'}`}
          </button>
        </>
      }
    >
      <div className="move-arm__filters">
        <div className="form-group">
          <label>Class</label>
          <select
            className="form-control"
            value={classId}
            onChange={(e) => {
              setClassId(e.target.value);
              setFromArm('');
              setToArm('');
              setChosen(new Set());
            }}
          >
            <option value="">Select class</option>
            {classes.map((c) => (
              <option key={c._id} value={c._id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label>Now in</label>
          <select
            className="form-control"
            value={fromArm}
            onChange={(e) => setFromArm(e.target.value)}
            disabled={!classId}
          >
            <option value="">Any arm</option>
            {arms.map((a) => (
              <option key={a.name} value={a.name}>
                Arm {a.name}
              </option>
            ))}
          </select>
        </div>
        <div className="form-group">
          <label>Move to</label>
          <select
            className="form-control"
            value={toArm}
            onChange={(e) => setToArm(e.target.value)}
            disabled={!classId || arms.length === 0}
          >
            <option value="">
              {classId && arms.length === 0
                ? 'This class has no arms'
                : 'Select arm'}
            </option>
            {arms.map((a) => (
              <option key={a.name} value={a.name}>
                Arm {a.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {!classId ? (
        <p className="move-arm__empty">Pick a class to list its students.</p>
      ) : loading ? (
        <div className="spinner" style={{ margin: '24px auto' }} />
      ) : shown.length === 0 ? (
        <p className="move-arm__empty">No students here.</p>
      ) : (
        <div className="move-arm__list">
          <label className="move-arm__row move-arm__row--head">
            <input
              type="checkbox"
              checked={allShownChosen}
              onChange={toggleAll}
            />
            <span>Select all {shown.length}</span>
          </label>
          {shown.map((s) => (
            <label key={s._id} className="move-arm__row">
              <input
                type="checkbox"
                checked={chosen.has(s._id)}
                onChange={() => toggle(s._id)}
              />
              <span className="move-arm__name">
                {s.lastName} {s.firstName}
              </span>
              <span className="badge badge--neutral">
                {s.studentProfile?.section
                  ? `Arm ${s.studentProfile.section}`
                  : 'No arm'}
              </span>
            </label>
          ))}
        </div>
      )}
    </Modal>
  );
}
