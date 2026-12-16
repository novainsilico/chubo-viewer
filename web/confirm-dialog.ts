export type Confirmation = {
  title: string;
  body: string;
  confirm: string;
  cancel: string;
};

let open = false;
// Asks the user to confirm a destructive action in a modal dialog. Resolves
// true only when the user selects the confirm button. The cancel button,
// Escape, and a second request while a dialog is open resolve false.
// It follows the pattern of every dialog: the actions come last, in the
// order safe, destructive, primary, and the safe action has the focus.
export function confirmDestructive({
  title,
  body,
  confirm,
  cancel,
}: Confirmation): Promise<boolean> {
  if (open) return Promise.resolve(false);
  open = true;
  return new Promise<boolean>((resolve) => {
    const dialog = document.createElement('dialog');
    dialog.className = 'confirm-dialog';
    const heading = document.createElement('h2');
    heading.id = 'confirm-title';
    heading.textContent = title;
    dialog.setAttribute('aria-labelledby', heading.id);
    const text = document.createElement('p');
    text.id = 'confirm-body';
    text.textContent = body;
    dialog.setAttribute('aria-describedby', text.id);
    const actions = document.createElement('div');
    actions.className = 'dialog-actions';
    const accept = document.createElement('button');
    accept.type = 'button';
    accept.className = 'destructive';
    accept.textContent = confirm;
    const keep = document.createElement('button');
    keep.type = 'button';
    keep.textContent = cancel;
    let done = false;
    const finish = (accepted: boolean) => {
      if (done) return;
      done = true;
      dialog.close();
      dialog.remove();
      open = false;
      resolve(accepted);
    };
    accept.addEventListener('click', () => finish(true));
    keep.addEventListener('click', () => finish(false));
    dialog.addEventListener('cancel', (event) => {
      event.preventDefault();
      finish(false);
    });
    // The browser can close a dialog without a cancel event.
    dialog.addEventListener('close', () => finish(false));
    actions.append(keep, accept);
    dialog.append(heading, text, actions);
    document.body.append(dialog);
    dialog.showModal();
    keep.focus();
  });
}
