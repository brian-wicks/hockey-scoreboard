import { useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PENALTY_OPTIONS } from "../../constants/penaltyOptions";

interface DropdownCoords {
  left: number;
  /** The popover's top edge, or its bottom edge when it drops up (see popoverPosition). */
  top: number;
}

interface Placement {
  dropUp: boolean;
  maxHeight: number;
  coords: DropdownCoords;
}

const VIEWPORT_PADDING_PX = 8;
const GAP_PX = 4;

/** The part of the page that can actually be seen, in position: fixed coordinates. On an iPad with the on-screen keyboard up
 * this is shorter than window.innerHeight suggests and may be scrolled down, so the
 * keyboard isn't counted as room for the list. */
function visibleArea() {
  const viewport = window.visualViewport;
  if (!viewport) return { top: 0, bottom: window.innerHeight };
  return { top: viewport.offsetTop, bottom: viewport.offsetTop + viewport.height };
}

let probe: HTMLDivElement | null = null;

/** Where getBoundingClientRect puts the top-left corner of position: fixed space. Usually
 * (0, 0). Safari on iPad measures from the visible area instead, so when the keyboard opens
 * over a field near the foot of the page and Safari slides the view down to show it, every
 * measured rect is off by that slide and a list placed from it lands too high. An empty
 * fixed element at 0, 0 measures the difference in any browser. */
function fixedOrigin() {
  if (!probe || !probe.isConnected) {
    probe = document.createElement("div");
    probe.dataset.viewportProbe = "";
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none";
    document.body.appendChild(probe);
  }
  const rect = probe.getBoundingClientRect();
  return { top: rect.top, left: rect.left };
}

function measurePlacement(container: HTMLElement): Placement {
  const measured = container.getBoundingClientRect();
  const origin = fixedOrigin();
  // The field's position in the same space the list is placed in.
  const rect = {
    top: measured.top - origin.top,
    bottom: measured.bottom - origin.top,
    left: measured.left - origin.left,
  };
  const visible = visibleArea();
  const availableBelow = visible.bottom - rect.bottom - VIEWPORT_PADDING_PX;
  const availableAbove = rect.top - visible.top - VIEWPORT_PADDING_PX;
  const dropUp = availableBelow < 180 && availableAbove > availableBelow;
  const available = dropUp ? availableAbove : availableBelow;
  return {
    dropUp,
    maxHeight: Math.max(120, Math.min(224, Math.floor(available))),
    coords: { left: rect.left, top: dropUp ? rect.top - GAP_PX : rect.bottom + GAP_PX },
  };
}

const samePlacement = (a: Placement | null, b: Placement) =>
  a !== null &&
  a.dropUp === b.dropUp &&
  a.maxHeight === b.maxHeight &&
  a.coords.left === b.coords.left &&
  a.coords.top === b.coords.top;

/** Fixed-position style for a popover placed by useDropdownPlacement. Dropping up anchors
 * the popover's bottom edge with a transform rather than CSS bottom, which iOS measures
 * from a different viewport height while the keyboard is showing. */
export function popoverPosition(coords: DropdownCoords, dropUp: boolean): React.CSSProperties {
  return { left: coords.left, top: coords.top, ...(dropUp ? { transform: "translateY(-100%)" } : {}) };
}

export function useDropdownPlacement(open: boolean) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  // Viewport-relative coordinates for the popover, which is portalled to <body> (see
  // the callers below) rather than positioned with CSS `absolute` against this
  // container — a plain `absolute` popover can be clipped by a scrolling ancestor or painted
  // underneath whatever comes later in the DOM (e.g. the Overlay panel after the team panels).
  const [placement, setPlacement] = useState<Placement | null>(null);
  const lastRef = useRef<Placement | null>(null);

  useLayoutEffect(() => {
    if (!open) {
      lastRef.current = null;
      setPlacement(null);
      return;
    }

    const update = () => {
      const container = containerRef.current;
      if (!container) return;
      const next = measurePlacement(container);
      if (samePlacement(lastRef.current, next)) return;
      lastRef.current = next;
      setPlacement(next);
    };

    update();
    // Re-measure every frame while open. When the iPad keyboard opens, Safari scrolls the
    // field into view with an animation and doesn't reliably fire scroll or resize events
    // along the way, so measuring only on events leaves the list where the field used to be.
    // Each frame is one getBoundingClientRect and no render unless something moved.
    let frame = requestAnimationFrame(function follow() {
      update();
      frame = requestAnimationFrame(follow);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  return {
    containerRef,
    dropUp: placement?.dropUp ?? false,
    maxHeight: placement?.maxHeight ?? 224,
    coords: placement?.coords ?? null,
  };
}

// ---------------------------------------------------------------------------
// Shared searchable-combobox behavior (open/draft/active-index state, keyboard
// nav, blur/Enter/mouse commit, dropdown placement) used by PenaltyReasonInput
// and SearchDropdownInput below, and by PenaltyItem's player-number field.
// Each caller supplies how options are found for the current input text
// (getOptions), how a picked option becomes a value (getOptionValue), and how
// any candidate value — picked or freely typed — is actually committed
// (onCommit), which lets PenaltyItem normalize/match free text against a
// roster while the other two just pass the value straight through.
// ---------------------------------------------------------------------------

interface UseComboboxFieldArgs<T> {
  value: string;
  getOptions: (inputValue: string) => T[];
  getOptionValue: (option: T) => string;
  onCommit: (rawValue: string) => string;
}

export function useComboboxField<T>({ value, getOptions, getOptionValue, onCommit }: UseComboboxFieldArgs<T>) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [activeIndex, setActiveIndex] = useState(-1);
  const suppressBlurCommitRef = useRef(false);
  const optionRefs = useRef<(HTMLButtonElement | null)[]>([]);
  const { containerRef, dropUp, maxHeight, coords } = useDropdownPlacement(open);

  const inputValue = open ? draft : value;
  const options = getOptions(inputValue);

  const normalizedActiveIndex =
    open && options.length > 0 ? Math.min(Math.max(activeIndex, 0), options.length - 1) : -1;

  const scrollOptionIntoView = (index: number) => {
    if (!open || index < 0) return;
    requestAnimationFrame(() => {
      optionRefs.current[index]?.scrollIntoView({ block: "nearest" });
    });
  };

  const openWithFirstActive = () => {
    setOpen(true);
    if (options.length > 0) {
      setActiveIndex(0);
      scrollOptionIntoView(0);
    } else {
      setActiveIndex(-1);
    }
  };

  const commitAndClose = (rawValue: string) => {
    const committed = onCommit(rawValue);
    setDraft(committed);
    setOpen(false);
    setActiveIndex(-1);
    return committed;
  };

  const selectOption = (option: T) => {
    commitAndClose(getOptionValue(option));
  };

  const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setDraft(e.target.value);
    setOpen(true);
    if (options.length > 0) {
      setActiveIndex(0);
      scrollOptionIntoView(0);
    }
  };

  const handleFocus = () => {
    setDraft(value);
    openWithFirstActive();
  };

  const handleBlur = (e: React.FocusEvent<HTMLInputElement>) => {
    if (suppressBlurCommitRef.current) {
      suppressBlurCommitRef.current = false;
      return;
    }
    commitAndClose(e.target.value);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (!open) {
        openWithFirstActive();
        return;
      }
      if (options.length === 0) return;
      e.preventDefault();
      const delta = e.key === "ArrowDown" ? 1 : -1;
      const baseIndex = normalizedActiveIndex === -1 ? 0 : normalizedActiveIndex;
      const nextIndex = (baseIndex + delta + options.length) % options.length;
      setActiveIndex(nextIndex);
      scrollOptionIntoView(nextIndex);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      if (open && normalizedActiveIndex >= 0 && normalizedActiveIndex < options.length) {
        selectOption(options[normalizedActiveIndex]);
        suppressBlurCommitRef.current = true;
        (e.target as HTMLInputElement).blur();
        return;
      }
      commitAndClose((e.target as HTMLInputElement).value);
      (e.target as HTMLInputElement).blur();
    }
  };

  const handleOptionMouseDown = (option: T) => (e: React.MouseEvent) => {
    e.preventDefault();
    selectOption(option);
  };

  return {
    containerRef,
    open,
    inputValue,
    options,
    normalizedActiveIndex,
    dropUp,
    maxHeight,
    coords,
    optionRefs,
    handleChange,
    handleFocus,
    handleBlur,
    handleKeyDown,
    handleOptionMouseDown,
    setActiveIndex,
  };
}

export function ComboboxDropdown<T>({
  open,
  coords,
  dropUp,
  maxHeight,
  options,
  activeIndex,
  optionRefs,
  onOptionMouseDown,
  onOptionMouseEnter,
  getOptionKey,
  renderOption,
  widthClassName = "w-56",
  emptyLabel = "No matches",
}: {
  open: boolean;
  coords: DropdownCoords | null;
  dropUp: boolean;
  maxHeight: number;
  options: T[];
  activeIndex: number;
  optionRefs: MutableRefObject<(HTMLButtonElement | null)[]>;
  onOptionMouseDown: (option: T) => (e: React.MouseEvent) => void;
  onOptionMouseEnter: (index: number) => void;
  getOptionKey: (option: T, index: number) => string;
  renderOption: (option: T) => ReactNode;
  widthClassName?: string;
  emptyLabel?: string;
}) {
  if (!open || !coords) return null;

  return createPortal(
    <div
      className={`ui fixed z-50 ${widthClassName} overflow-auto rounded-sm border border-line bg-canvas`}
      style={{ ...popoverPosition(coords, dropUp), maxHeight: `${maxHeight}px` }}
    >
      {options.length === 0 ? (
        <div className="px-2 py-1 text-xs text-muted">{emptyLabel}</div>
      ) : (
        options.map((option, index) => (
          <button
            key={getOptionKey(option, index)}
            type="button"
            ref={(el) => {
              optionRefs.current[index] = el;
            }}
            onMouseDown={onOptionMouseDown(option)}
            onMouseEnter={() => onOptionMouseEnter(index)}
            className={`w-full text-left px-2 py-1 text-xs text-ink hover:bg-surface ${
              index === activeIndex ? "bg-canvas" : ""
            }`}
          >
            {renderOption(option)}
          </button>
        ))
      )}
    </div>,
    document.body,
  );
}

interface PenaltyReasonInputProps {
  value: string;
  onChange: (value: string) => void;
  inputClassName: string;
  /** Class for the wrapping container div. Pass "relative flex-1 min-w-0" when this
   * needs to grow to fill a flex row (e.g. alongside a fixed-width button) — a bare
   * "relative" div has no intrinsic width, so an inputClassName of "w-full" alone
   * won't actually fill the row without this. Defaults to "relative". */
  containerClassName?: string;
}

export function PenaltyReasonInput({ value, onChange, inputClassName, containerClassName = "relative" }: PenaltyReasonInputProps) {
  const combobox = useComboboxField({
    value,
    getOptions: (inputValue) => {
      const normalized = inputValue.trim().toLowerCase();
      return PENALTY_OPTIONS.filter(
        (option) => !normalized || option.code.toLowerCase().includes(normalized) || option.label.toLowerCase().includes(normalized),
      );
    },
    getOptionValue: (option) => option.code,
    onCommit: (rawValue) => {
      onChange(rawValue);
      return rawValue;
    },
  });

  return (
    <div ref={combobox.containerRef} className={containerClassName}>
      <input
        value={combobox.inputValue}
        onChange={combobox.handleChange}
        onFocus={combobox.handleFocus}
        onBlur={combobox.handleBlur}
        onKeyDown={combobox.handleKeyDown}
        className={inputClassName}
        placeholder="Infraction"
      />
      <ComboboxDropdown
        open={combobox.open}
        coords={combobox.coords}
        dropUp={combobox.dropUp}
        maxHeight={combobox.maxHeight}
        options={combobox.options}
        activeIndex={combobox.normalizedActiveIndex}
        optionRefs={combobox.optionRefs}
        onOptionMouseDown={combobox.handleOptionMouseDown}
        onOptionMouseEnter={combobox.setActiveIndex}
        getOptionKey={(option) => option.code}
        renderOption={(option) => (
          <>
            <span className="tabular-nums">{option.code}</span>
            <span className="text-muted"> - {option.label}</span>
          </>
        )}
      />
    </div>
  );
}

export interface SearchOption {
  value: string;
  label?: string;
}

export function SearchDropdownInput({
  value,
  onChange,
  inputClassName,
  placeholder,
  options,
  containerClassName = "relative",
}: {
  value: string;
  onChange: (value: string) => void;
  inputClassName: string;
  placeholder: string;
  options: SearchOption[];
  /** Class for the wrapping container div. Pass "relative flex-1 min-w-0" when this
   * needs to grow to fill a flex row (e.g. alongside a fixed-width button) — a bare
   * "relative" div has no intrinsic width, so an inputClassName of "w-full" alone
   * won't actually fill the row without this. Defaults to "relative". */
  containerClassName?: string;
}) {
  const combobox = useComboboxField({
    value,
    getOptions: (inputValue) => {
      const normalized = inputValue.trim().toLowerCase();
      if (!normalized) return options;
      return options.filter(
        (option) => option.value.toLowerCase().includes(normalized) || (option.label ?? "").toLowerCase().includes(normalized),
      );
    },
    getOptionValue: (option) => option.value,
    onCommit: (rawValue) => {
      onChange(rawValue);
      return rawValue;
    },
  });

  return (
    <div ref={combobox.containerRef} className={containerClassName}>
      <input
        value={combobox.inputValue}
        onChange={combobox.handleChange}
        onFocus={combobox.handleFocus}
        onBlur={combobox.handleBlur}
        onKeyDown={combobox.handleKeyDown}
        className={inputClassName}
        placeholder={placeholder}
      />
      <ComboboxDropdown
        open={combobox.open}
        coords={combobox.coords}
        dropUp={combobox.dropUp}
        maxHeight={combobox.maxHeight}
        options={combobox.options}
        activeIndex={combobox.normalizedActiveIndex}
        optionRefs={combobox.optionRefs}
        onOptionMouseDown={combobox.handleOptionMouseDown}
        onOptionMouseEnter={combobox.setActiveIndex}
        getOptionKey={(option, index) => `${option.value}-${index}`}
        renderOption={(option) => (
          <>
            <span className="tabular-nums">{option.value}</span>
            {option.label ? <span className="text-muted"> - {option.label}</span> : null}
          </>
        )}
      />
    </div>
  );
}
