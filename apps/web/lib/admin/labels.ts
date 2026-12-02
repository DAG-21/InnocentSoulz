// Human labels for the admin console (alert kinds, blip kind, reported condition).

const ALERT_KIND_LABELS: Record<string, string> = {
  no_helper_in_range: 'No helper in range',
  no_helper_reached: 'Helpers matched but none reached',
  lost_animal_report: 'Lost animal reported',
};

const NEED_LABELS: Record<string, string> = {
  injured: 'Injured',
  sick: 'Sick',
  trapped: 'Trapped',
  abandoned: 'Abandoned',
  other: 'Needs help',
  lost: 'Lost animal',
};

const CONDITION_LABELS: Record<string, string> = {
  conscious: 'Conscious',
  can_move: 'Can move',
  aggressive_or_scared: 'Aggressive or scared',
};

export const alertKindLabel = (kind: string): string => ALERT_KIND_LABELS[kind] ?? kind;
export const needLabel = (need: string): string => NEED_LABELS[need] ?? need;
export const conditionLabels = (c: string[] | null | undefined): string[] => (c ?? []).map((x) => CONDITION_LABELS[x] ?? x);
export const yesNoUnknown = (v: boolean | null | undefined): string => (v === true ? 'yes' : v === false ? 'no' : 'unknown');
