import { useState } from 'react';
import { Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { resultService } from '../../services/api';

/**
 * Removes every score in one subject for a class and term, for a subject filed
 * in the wrong place: a new teacher entered a class's BST scores under Basic
 * Technology as well, and the per-row bin (RemoveScoreButton) meant one click
 * and one confirmation per child.
 *
 * The server decides who may, by the same rule as removing one score: a
 * teacher within their scope while none of them is published, an admin at any
 * time (POST /results/remove-subject).
 */
export default function RemoveSubjectScoresButton({
  filters,
  className,
  subjectName,
  count,
  publishedCount = 0,
  onRemoved,
  onReload,
}) {
  const [busy, setBusy] = useState(false);
  if (!count) return null;

  const remove = async () => {
    const published = publishedCount
      ? `\n\n${publishedCount} of them ${publishedCount === 1 ? 'is' : 'are'} published: the class figures will be recalculated, and each removal is recorded in the audit log.`
      : '';
    if (
      !window.confirm(
        `Remove all ${count} ${subjectName || ''} score${count === 1 ? '' : 's'} in ${className || 'this class'} for ${filters.term} ${filters.academicYear}?\n\nUse this when the class does not take the subject, or the scores were entered under the wrong subject. The subject will no longer appear on these report cards, and this cannot be undone.${published}`,
      )
    )
      return;
    setBusy(true);
    try {
      const res = await resultService.removeSubject({
        class: filters.class,
        subject: filters.subject,
        term: filters.term,
        academicYear: filters.academicYear,
      });
      toast.success(res.data.message || 'Scores removed');
      onRemoved?.();
    } catch (err) {
      // No answer is not a refusal: the request may have gone through after
      // the page stopped waiting, as the first one in production did. Say so,
      // and reload so the table shows what is really there.
      if (!err.response) {
        toast.error(
          'No answer from the server. The scores may have been removed; reloading to check.',
        );
      } else {
        toast.error(
          err.response.data?.message || 'Could not remove the scores',
        );
      }
      onReload?.();
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      className="btn btn--ghost btn--sm"
      style={{ color: 'var(--clr-danger)' }}
      onClick={remove}
      disabled={busy}
      title="Remove every score in this subject for this class and term"
    >
      <Trash2 size={14} /> {busy ? 'Removing...' : `Remove all ${count}`}
    </button>
  );
}
