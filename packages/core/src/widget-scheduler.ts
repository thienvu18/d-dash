import type { PersistedWidget } from "./schema.js";
import type { ExecuteAllWidgetsInput, ExecuteWidgetResult } from "./dashboard-runtime.js";

type Job = {
  widget: PersistedWidget;
  index: number;
  priority: number;
  waiting: number;
  dependents: Job[];
  controller?: AbortController;
};

/** Each batch owns its dependency graph. Drop only DFS back edges, as in f-report. */
function graph(input: ExecuteAllWidgetsInput): Job[] {
  const rank = new Map(input.priority?.map((id, index) => [id, index]));
  const jobs: Job[] = input.session.widgets.map((widget, index) => ({
    widget, index, priority: rank.get(widget.id) ?? Infinity,
    waiting: 0, dependents: [],
  }));
  const byId = new Map(jobs.map(job => [job.widget.id, job]));
  const visiting = new Set<Job>();
  const visited = new Set<Job>();
  function visit(job: Job) {
    if (visited.has(job)) return;
    visiting.add(job);
    const id = job.widget.id;
    if (input.dependencies && Object.hasOwn(input.dependencies, id)) {
      for (const dependency of new Set(input.dependencies[id])) {
        const parent = byId.get(dependency);
        if (!parent || visiting.has(parent)) continue;
        visit(parent);
        parent.dependents.push(job);
        job.waiting++;
      }
    }
    visiting.delete(job);
    visited.add(job);
  }
  jobs.forEach(visit);
  return jobs;
}

type Batch = {
  ready: Job[];
  start(job: Job): void;
};

/** One work-conserving queue per runtime, including retries and frame collectors. */
export function createWidgetScheduler(limit: number, timeoutMs: number) {
  if (!Number.isSafeInteger(limit) || limit < 1) throw new RangeError("Invalid maxConcurrentWidgets");
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2147483647) {
    throw new RangeError("Invalid widgetTimeoutMs");
  }
  let active = 0;
  const batches = new Set<Batch>();

  function pump() {
    for (const batch of batches) {
      while (active < limit && batch.ready.length) {
        const job = batch.ready.shift()!;
        active++;
        batch.start(job);
      }
      if (active >= limit) return;
    }
  }

  return function schedule(
    input: ExecuteAllWidgetsInput,
    execute: (widget: PersistedWidget, signal: AbortSignal) => Promise<ExecuteWidgetResult>,
    notify: (outcome: ExecuteWidgetResult, durationMs: number) => void,
    timeoutError: (id: string) => Error,
  ): Promise<ExecuteWidgetResult[]> {
    const jobs = graph(input);
    if (!jobs.length) return Promise.resolve([]);
    const results: ExecuteWidgetResult[] = new Array(jobs.length);
    let remaining = jobs.length;
    const { signal } = input;
    const order = (a: Job, b: Job) => a.priority - b.priority || a.index - b.index;
    const ready = jobs.filter(job => !job.waiting).sort(order);

    return new Promise(resolve => {
      const batch = { ready, start };
      function finish(job: Job, outcome: ExecuteWidgetResult, duration = 0) {
        results[job.index] = outcome;
        if (job.controller) active--;
        if (!signal?.aborted) {
          for (const child of job.dependents) {
            if (--child.waiting === 0) ready.push(child);
          }
          if (job.dependents.length) ready.sort(order);
        }
        notify(outcome, duration);
        if (--remaining === 0) {
          batches.delete(batch);
          signal?.removeEventListener("abort", cancel);
          resolve(results);
        }
      }

      function cancel() {
        ready.length = 0;
        for (const job of jobs) {
          if (results[job.index]) continue;
          if (job.controller) job.controller.abort();
          else finish(job, { widgetId: job.widget.id, status: "cancelled" });
        }
        pump();
      }

      function start(job: Job) {
        const widgetId = job.widget.id;
        const controller = job.controller = new AbortController();
        const startMs = Date.now();
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs);
        function settle(outcome: ExecuteWidgetResult) {
          if (results[job.index]) return;
          clearTimeout(timer);
          controller.signal.removeEventListener("abort", abort);
          finish(job, outcome, Date.now() - startMs);
          pump();
        }
        function abort() {
          settle(timedOut
            ? { widgetId, status: "rejected", error: timeoutError(widgetId) }
            : { widgetId, status: "cancelled" });
        }
        controller.signal.addEventListener("abort", abort);
        execute(job.widget, controller.signal).then(settle, error => {
          settle({ widgetId, status: "rejected", error });
        });
      }

      batches.add(batch);
      if (signal?.aborted) return cancel();
      signal?.addEventListener("abort", cancel, { once: true });
      pump();
    });
  };
}
