import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { resultService } from '../../services/api';

/**
 * Removes one student's score in one subject, for a student who does not take
 * it. Emptying the boxes cannot do this: the save skips empty rows
 * (hasScoreEntry), so a 0 typed by mistake used to stay on the report card as
 * an F in a subject the child never sat.
 *
 * The server decides who may: a teacher within their scope until the results
 * are published, an admin at any time (DELETE /results/:id).
 */
export default function RemoveScoreButton({
  result,
  studentName,
  subjectName,
  onRemoved,
}) {
  const [busy, setBusy] = useState(false);
  if (!result?._id) return null;

  const remove = async () => {
    const published = result.isPublished
      ? '\n\nThis score is published: the class figures for the subject will be recalculated, and the change is recorded in the audit log.'
      : '';
    if (
      !window.confirm(
        `Remove ${studentName}'s ${subjectName || ''} score?\n\nUse this when they do not take the subject. The subject will no longer appear on their report card.${published}`,
      )
    )
      return;
    setBusy(true);
    try {
      await resultService.remove(result._id);
      toast.success('Score removed');
      onRemoved?.();
    } catch (err) {
      toast.error(err.response?.data?.message || 'Could not remove the score');
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="btn btn--ghost btn--sm btn--icon"
      style={{ color: 'var(--clr-danger)' }}
      onClick={remove}
      disabled={busy}
      title="Remove this score (student does not take the subject)"
      aria-label={`Remove ${studentName}'s score`}
    >
      <Trash2 size={14} />
    </button>
  );
}
