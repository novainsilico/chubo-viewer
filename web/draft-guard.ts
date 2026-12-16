import type { Draft } from './editor-components';
import type { DraftPurpose } from './session.ts';

let pending: Promise<boolean> | undefined;
// Asks what to do with the edits that are not in the document yet: before a
// save, apply or discard them and save; before the draft is left, discard
// them. Resolves true when the caller can go on. "Keep editing" and Escape
// resolve false and focus the first edit.
export function resolveComponentDrafts(
  drafts: Draft[],
  purpose: DraftPurpose = 'save',
): Promise<boolean> {
  if (!drafts.length) return Promise.resolve(true);
  if (pending) return pending;
  pending = new Promise<boolean>((resolve) => {
    const saving = purpose === 'save';
    const one = drafts.length === 1;
    const edits = one
      ? `your ${drafts[0]!.kind} edit`
      : `your ${drafts.length} edits`;
    const dialog = document.createElement('dialog');
    dialog.className = 'draft-dialog';
    const title = document.createElement('h2');
    title.id = 'draft-dialog-title';
    title.textContent = saving
      ? `Apply ${edits} before saving?`
      : `Discard ${edits}?`;
    dialog.setAttribute('aria-labelledby', title.id);
    const explanation = document.createElement('p');
    explanation.id = 'draft-dialog-description';
    explanation.textContent = one
      ? 'This edit is not in the document yet.'
      : 'These edits are not in the document yet.';
    // Explains why "Apply and save" is unavailable.
    const blocked = document.createElement('p');
    blocked.id = 'draft-dialog-blocked';
    blocked.textContent = one
      ? `You can apply the ${drafts[0]!.kind} edit once it has no errors.`
      : 'You can apply the edits once they have no errors.';
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const finish = (accepted: boolean) => {
      dialog.close();
      dialog.remove();
      pending = undefined;
      resolve(accepted);
      if (!accepted) drafts[0]?.focus();
    };
    const keep = document.createElement('button');
    keep.type = 'button';
    keep.textContent = 'Keep editing';
    keep.onclick = () => finish(false);
    const discard = document.createElement('button');
    discard.type = 'button';
    discard.className = 'destructive';
    discard.textContent = `${one ? 'Discard edit' : 'Discard edits'}${saving ? ' and save' : ''}`;
    discard.onclick = () => {
      drafts.forEach((draft) => draft.discard());
      finish(true);
    };
    const apply = document.createElement('button');
    apply.type = 'button';
    apply.className = 'primary';
    apply.textContent = 'Apply and save';
    apply.setAttribute('aria-describedby', blocked.id);
    const refresh = () => {
      const valid = drafts.every((draft) => draft.isValid());
      apply.disabled = !valid;
      blocked.hidden = valid || !saving;
      const description = blocked.hidden
        ? explanation.id
        : `${explanation.id} ${blocked.id}`;
      if (dialog.getAttribute('aria-describedby') !== description)
        dialog.setAttribute('aria-describedby', description);
    };
    refresh();
    const timer = window.setInterval(refresh, 100);
    apply.onclick = () => {
      if (
        drafts.every((draft) => draft.isValid()) &&
        drafts.every((draft) => draft.apply())
      )
        finish(true);
    };
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    dialog.addEventListener('close', () => window.clearInterval(timer), {
      once: true,
    });
    // Leaving the draft never applies an edit: applying it would only lead to
    // the question of discarding the changes.
    actions.append(keep, discard, ...(saving ? [apply] : []));
    dialog.append(title, explanation, blocked, actions);
    document.body.append(dialog);
    dialog.showModal();
    keep.focus();
  });
  return pending;
}
