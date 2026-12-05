import { STATE_LABEL, type CatalogState } from "@/lib/feed-catalog";

const TONE: Record<CatalogState, string> = {
  published: "bg-green-100 text-green-900 dark:bg-green-950 dark:text-green-200",
  pending: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  normal: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  discarded: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
  retired: "bg-neutral-100 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300",
  gone: "bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-400",
};

export function StateChip({ state }: { state: CatalogState }) {
  return <span className={`inline-flex min-h-6 items-center rounded-md px-2 text-xs font-semibold whitespace-nowrap ${TONE[state]}`}>{STATE_LABEL[state]}</span>;
}
