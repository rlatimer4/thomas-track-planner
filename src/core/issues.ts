import { RULES, type Issue, type Severity } from './validate';

export interface IssueGroup {
  rule: string;
  severity: Severity;
  title: string;
  why: string;
  items: Issue[];
  /** Every piece involved, for highlighting the whole group. */
  uids: string[];
}

const ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

/** Combine repeated findings of the same check, most serious first. */
export function groupIssues(issues: Issue[]): IssueGroup[] {
  const groups = new Map<string, IssueGroup>();
  for (const i of issues) {
    const key = `${i.severity}|${i.rule}`;
    let g = groups.get(key);
    if (!g) {
      const about = RULES[i.rule];
      groups.set(
        key,
        (g = { rule: i.rule, severity: i.severity, title: about?.title ?? i.rule, why: about?.why ?? '', items: [], uids: [] }),
      );
    }
    g.items.push(i);
    g.uids = [...new Set([...g.uids, ...i.uids])];
  }
  return [...groups.values()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
}
