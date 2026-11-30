import type { KeyboardShortcut, StreamDeckConfig } from "./types";

export const defaultShortcuts: KeyboardShortcut[] = [
  { key: " ", action: "toggleClock", description: "Toggle clock" },
  { key: "ArrowUp", action: "clockIncrease", description: "Increase clock" },
  { key: "ArrowDown", action: "clockDecrease", description: "Decrease clock" },
  { key: "ArrowLeft", action: "homeScoreUp", description: "Home score +1" },
  { key: "ArrowRight", action: "awayScoreUp", description: "Away score +1" },
  { key: "ArrowLeft", ctrl: true, action: "homeShotsUp", description: "Home shots +1" },
  { key: "ArrowRight", ctrl: true, action: "awayShotsUp", description: "Away shots +1" },
  { key: "ArrowLeft", shift: true, action: "homeScoreDown", description: "Home score -1" },
  { key: "ArrowRight", shift: true, action: "awayScoreDown", description: "Away score -1" },
  { key: "ArrowLeft", ctrl: true, shift: true, action: "homeShotsDown", description: "Home shots -1" },
  { key: "ArrowRight", ctrl: true, shift: true, action: "awayShotsDown", description: "Away shots -1" },
  { key: "ArrowLeft", alt: true, action: "homePenaltyAdd", description: "Add home penalty" },
  { key: "ArrowRight", alt: true, action: "awayPenaltyAdd", description: "Add away penalty" },
  {
    key: "ArrowLeft",
    shift: true,
    alt: true,
    action: "homePenaltyRemoveEarliest",
    description: "Remove earliest home penalty",
  },
  {
    key: "ArrowRight",
    shift: true,
    alt: true,
    action: "awayPenaltyRemoveEarliest",
    description: "Remove earliest away penalty",
  },
  { key: "[", action: "prevPeriod", description: "Previous period" },
  { key: "]", action: "nextPeriod", description: "Next period" },
];

export const defaultStreamDeckConfig: StreamDeckConfig = {
  buttons: [
    {
      "id": "btn-0",
      "label": "HOME GOAL",
      "action": "homeScoreUp",
      "backgroundColor": "#1e3a8a",
      "textColor": "#ffffff",
      "icon": "Goal",
      "colorSource": "home"
    },
    {
      "id": "btn-1",
      "label": "HOME SHOT",
      "action": "homeShotsUp",
      "backgroundColor": "#1e40af",
      "textColor": "#ffffff",
      "icon": "Puck",
      "colorSource": "home"
    },
    {
      "id": "btn-2",
      "label": "Start/Stop",
      "action": "toggleClock",
      "backgroundColor": "#065f46",
      "textColor": "#ffffff",
      "icon": "Timer"
    },
    {
      "id": "btn-3",
      "label": "AWAY SHOT",
      "action": "awayShotsUp",
      "backgroundColor": "#991b1b",
      "textColor": "#ffffff",
      "icon": "Puck",
      "colorSource": "away"
    },
    {
      "id": "btn-4",
      "label": "AWAY GOAL",
      "action": "awayScoreUp",
      "backgroundColor": "#7f1d1d",
      "textColor": "#ffffff",
      "icon": "Goal",
      "colorSource": "away"
    },
    {
      "id": "btn-5",
      "label": "Home -1",
      "action": "homeScoreDown",
      "backgroundColor": "#1e3a8a",
      "textColor": "#ffffff",
      "icon": "ChevronDown",
      "colorSource": "home"
    },
    {
      "id": "btn-6",
      "label": "H. Shots -1",
      "action": "homeShotsDown",
      "backgroundColor": "#1e40af",
      "textColor": "#ffffff",
      "icon": "ChevronDown",
      "colorSource": "home"
    },
    {
      "id": "btn-7",
      "label": "Next Period",
      "action": "nextPeriod",
      "backgroundColor": "#3f3f46",
      "textColor": "#ffffff",
      "icon": "ArrowRight"
    },
    {
      "id": "btn-8",
      "label": "A. Shots -1",
      "action": "awayShotsDown",
      "backgroundColor": "#991b1b",
      "textColor": "#ffffff",
      "icon": "ChevronDown",
      "colorSource": "away"
    },
    {
      "id": "btn-9",
      "label": "Away -1",
      "action": "awayScoreDown",
      "backgroundColor": "#7f1d1d",
      "textColor": "#ffffff",
      "icon": "ChevronDown",
      "colorSource": "away"
    },
    {
      "id": "btn-10",
      "label": "H. Penalty",
      "action": "homePenaltyAdd",
      "backgroundColor": "#1e3a8a",
      "textColor": "#ffffff",
      "icon": "Whistle",
      "colorSource": "home"
    },
    {
      "id": "btn-11",
      "label": "Remove Penalty",
      "action": "homePenaltyRemoveEarliest",
      "backgroundColor": "#1e40af",
      "textColor": "#ffffff",
      "icon": "RotateCcw",
      "colorSource": "home"
    },
    {
      "id": "btn-12",
      "label": "Previous Period",
      "action": "prevPeriod",
      "backgroundColor": "#3f3f46",
      "textColor": "#ffffff",
      "icon": "ArrowLeft"
    },
    {
      "id": "btn-13",
      "label": "Remove Penalty",
      "action": "awayPenaltyRemoveEarliest",
      "backgroundColor": "#991b1b",
      "textColor": "#ffffff",
      "icon": "RotateCcw",
      "colorSource": "away"
    },
    {
      "id": "btn-14",
      "label": "A. Penalty",
      "action": "awayPenaltyAdd",
      "backgroundColor": "#7f1d1d",
      "textColor": "#ffffff",
      "icon": "Whistle",
      "colorSource": "away"
    }
  ],
};

/** Saved shortcuts, plus defaults for any action added since they were saved. */
export const withMissingDefaultShortcuts = (shortcuts: KeyboardShortcut[]): KeyboardShortcut[] => {
  const existingActions = new Set(shortcuts.map((shortcut) => shortcut.action));
  return [...shortcuts, ...defaultShortcuts.filter((shortcut) => !existingActions.has(shortcut.action))];
};
