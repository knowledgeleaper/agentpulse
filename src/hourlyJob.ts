// Runs a minute after start, then hourly, never overlapping itself; a restart catches up on anything that was due
export function runHourly(task: () => Promise<unknown>): NodeJS.Timeout {
  let running = false;
  const tick = () => {
    if (running) return;
    running = true;
    task().catch((err) => console.error(JSON.stringify({ hourly_job_failed: err instanceof Error ? err.message : String(err) })))
      .finally(() => { running = false; });
  };
  setTimeout(tick, 60_000).unref();
  const timer = setInterval(tick, 3_600_000);
  timer.unref();
  return timer;
}
