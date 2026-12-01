import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "../components/control-panel/ui/ConfirmDialog";

/** Open modals, newest last. Only the newest one answers Enter and Escape. */
const openModals: symbol[] = [];

/** True while any modal using useModalKeyboard is open, so page-wide shortcuts can stand down. */
export function isModalOpen() {
  return openModals.length > 0;
}

const NON_TEXT_INPUT_TYPES = new Set(["button", "checkbox", "color", "file", "image", "radio", "range", "reset", "submit"]);

/** Enter submits from a text field or from nowhere in particular. Buttons, selects, links and
 * text areas keep their own Enter behaviour. */
function enterSubmitsFrom(target: EventTarget | null) {
  if (!(target instanceof HTMLElement) || target === document.body) return true;
  if (target.isContentEditable) return false;
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUT_TYPES.has(target.type);
  return !(target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement || target instanceof HTMLButtonElement || target instanceof HTMLAnchorElement);
}

/** Fields that save on blur (TeamEditorFields, for one) only commit what was typed when they
 * lose focus, so blur first and act once React has applied that commit. */
function afterCommittingFocusedField(action: () => void) {
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  setTimeout(action, 0);
}

interface ModalKeyboardOptions {
  /** Enter runs this. Give it the same handler as the submit button so it gets the same checks. */
  onSubmit?: () => void;
  /** Escape runs this. */
  onEscape?: () => void;
  enabled?: boolean;
}

export function useModalKeyboard({ onSubmit, onEscape, enabled = true }: ModalKeyboardOptions) {
  const handlers = useRef({ onSubmit, onEscape });
  handlers.current = { onSubmit, onEscape };

  useEffect(() => {
    if (!enabled) return;
    const id = Symbol("modal");
    openModals.push(id);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (openModals[openModals.length - 1] !== id || event.isComposing) return;
      if (event.key === "Escape") {
        // A colour picker or popup inside the modal already closed itself with this press.
        if (event.defaultPrevented || !handlers.current.onEscape) return;
        event.preventDefault();
        afterCommittingFocusedField(() => handlers.current.onEscape?.());
      } else if (event.key === "Enter") {
        if (event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
        if (!handlers.current.onSubmit || !enterSubmitsFrom(event.target)) return;
        event.preventDefault();
        afterCommittingFocusedField(() => handlers.current.onSubmit?.());
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      const index = openModals.indexOf(id);
      if (index !== -1) openModals.splice(index, 1);
    };
  }, [enabled]);
}

/**
 * Closing a modal that has unsaved input asks first. Use requestClose for Escape, the close
 * button, the backdrop and Cancel, and render discardDialog inside the modal.
 */
export function useConfirmClose(isDirty: () => boolean, onClose: () => void) {
  const [confirming, setConfirming] = useState(false);
  const latest = useRef({ isDirty, onClose });
  latest.current = { isDirty, onClose };

  const requestClose = () => {
    if (latest.current.isDirty()) setConfirming(true);
    else latest.current.onClose();
  };

  const discardDialog = (
    <ConfirmDialog
      open={confirming}
      title="Discard your changes?"
      message="What you've entered in this window will be lost."
      confirmLabel="Discard"
      cancelLabel="Keep editing"
      onConfirm={() => {
        setConfirming(false);
        latest.current.onClose();
      }}
      onCancel={() => setConfirming(false)}
    />
  );

  return { requestClose, discardDialog };
}
