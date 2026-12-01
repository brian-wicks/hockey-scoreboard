import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { HexColorInput, HexColorPicker } from "react-colorful";
import { cn } from "../../../utils/cn";
import { useDropdownPlacement } from "../DropdownInputs";
import { inputClass } from "./primitives";

interface ColorPickerProps {
  value: string;
  onChange: (hex: string) => void;
  className?: string;
  /** Accessible name for the swatch/hex controls, e.g. "Home team color". Defaults to "Color". */
  label?: string;
}

/** Swatch + hex field that opens a themed react-colorful popover, replacing the
 * OS-native <input type="color"> picker everywhere a team/button color is edited. */
export function ColorPicker({ value, onChange, className, label = "Color" }: ColorPickerProps) {
  const [open, setOpen] = useState(false);
  const { containerRef, dropUp, coords } = useDropdownPlacement(open);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (containerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Tells a surrounding modal this Escape only closed the picker.
      e.preventDefault();
      setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, containerRef]);

  return (
    <div ref={containerRef} className={cn("relative flex gap-3", className)}>
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label={`${label} swatch`}
        aria-expanded={open}
        className="w-12 h-12 shrink-0 rounded-sm border border-line cursor-pointer  focus:outline-none"
        style={{ backgroundColor: value }}
      />
      <HexColorInput
        color={value}
        onChange={onChange}
        prefixed
        aria-label={label}
        className={`flex-1 ${inputClass} tabular-nums uppercase`}
      />
      {open &&
        coords &&
        createPortal(
          <div
            ref={popoverRef}
            className="ui control-panel-color-popover fixed z-50 p-3 rounded-sm border border-line bg-canvas"
            style={{
              left: coords.left,
              ...(dropUp ? { bottom: coords.bottom } : { top: coords.top }),
            }}
          >
            <HexColorPicker color={value} onChange={onChange} />
          </div>,
          document.body,
        )}
    </div>
  );
}
