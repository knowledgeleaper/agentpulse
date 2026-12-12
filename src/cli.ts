import { dirname, join } from 'node:path';
import { AnalyticsStore } from './db.ts';
import { buildEdgeEvent } from './edge.ts';
import { startStdioMcpServer } from './mcp.ts';
import { buildOverviewReport, querySemanticMetric } from './metrics.ts';
import { eventQuotaFor } from './eventQuota.ts';
import { loadHostedSigns } from './hostedSigns.ts';
import { keepIpDatabaseFresh } from './ipDatabaseRefresh.ts';
import { agenticTrends } from './agenticTrends.ts';
import { reportMailer } from './reportMailer.ts';
import { scheduleExpiryReminders } from './expiryReminders.ts';
import { scheduleWeeklyReports, unsubscribeUrl } from './reportSender.ts';
import { recordSelfTest } from './selfTestConfession.ts';
import { weeklyEmail } from './weeklyEmail.ts';
import { operatorNote, weeklyReport } from './weeklyReport.ts';
import { createAnalyticsServer } from './server.ts';

const dbPath = process.env.AGENTPULSE_DB || './data/agentpulse.sqlite';
const publicUrl = (process.env.AGENTPULSE_PUBLIC_URL || 'https://fetchedby.com').replace(/\/+$/, '');
const command = process.argv[2] ?? 'serve';
const port = Number(process.env.PORT ?? '4310');

function getArgFlag(flag: string): string | undefined {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return undefined;
}

const siteId = getArgFlag('--site') ?? 'default';

const store = new AnalyticsStore(dbPath);

if (command === 'serve') {
  const bootstrapped = store.bootstrapAdminFromEnv();
  if (bootstrapped) {
    console.log(`Bootstrapped initial owner account: ${bootstrapped.email}`);
  }
  // Off unless asked for: it downloads DB-IP's free databases (about 12 MB a month) next to the database
  if (process.env.AGENTPULSE_IPDB === 'dbip') keepIpDatabaseFresh(process.env.AGENTPULSE_IPDB_DIR || join(dirname(dbPath), 'ipdb'));
  const hosted = await loadHostedSigns();
  console.log(`Automation checks: open${hosted ? ` + ${hosted} hosted` : ' only'}`);
  const mailer = reportMailer();
  if (mailer) {
    scheduleWeeklyReports({ store, mailer, publicUrl });
    scheduleExpiryReminders({ store, mailer, publicUrl });
  }
  console.log(`Weekly email reports: ${mailer ? 'on' : 'off (no SES settings)'}`);
  const server = createAnalyticsServer(store);
  server.listen(port, () => {
    console.log(`FetchedBy listening on http://localhost:${port} (db: ${dbPath})`);
  });
} else if (command === 'create-user') {
  const email = getArgFlag('--email');
  const password = getArgFlag('--password');
  const role = getArgFlag('--role') === 'owner' ? 'owner' : 'member';
  if (!email || !password) {
    console.error('Usage: node src/cli.ts create-user --email user@example.com --password secret [--role owner|member]');
    store.close();
    process.exitCode = 1;
  } else {
    const user = store.createUser(email, password, role);
    console.log(JSON.stringify(user, null, 2));
    store.close();
  }
} else if (command === 'mcp') {
  startStdioMcpServer(store);
} else if (command === 'sites') {
  console.log(JSON.stringify(store.listSites(), null, 2));
  store.close();
} else if (command === 'seed') {
  // Simulate a realistic mix of Edge+JS human merge, AI proxy, empty JS shell, browser agent, and MCP tool calls
  const edgeHuman = buildEdgeEvent({
    siteId,
    method: 'GET',
    path: '/pricing',
    userAgent: 'Mozilla/5.0 Chrome/130.0',
    statusCode: 200,
    bytesOut: 18400,
    durationMs: 12,
  });
  store.ingest(edgeHuman.payload);
  store.ingest({
    siteId,
    traceId: edgeHuman.traceId,
    surface: 'web_js',
    eventName: 'pageview',
    path: '/pricing',
    userAgent: 'Mozilla/5.0 Chrome/130.0',
    behavior: { pointerEntropy: 0.78, scrollEvents: 5 },
  });
  store.ingest({
    siteId,
    surface: 'http_edge',
    eventName: 'pageview',
    path: '/pricing',
    userAgent: 'ChatGPT-User/1.0',
    ip: '23.98.142.5',
    statusCode: 200,
    bytesOut: 18400,
  });
  store.ingest({
    siteId,
    surface: 'http_edge',
    eventName: 'pageview',
    path: '/docs/quickstart',
    userAgent: 'PerplexityBot/1.0',
    statusCode: 200,
    bytesOut: 2100,
    behavior: { emptyShell: true },
  });
  store.ingest({
    siteId,
    surface: 'web_js',
    eventName: 'pageview',
    path: '/signup',
    userAgent: 'Mozilla/5.0 HeadlessChrome/130.0',
    behavior: { webdriver: true, pointerEntropy: 0.01 },
  });
  store.ingest({
    siteId,
    surface: 'mcp_tool',
    eventName: 'mcp_call',
    mcpClientName: 'Claude Code',
    mcpToolName: 'query_docs',
    mcpSuccess: true,
    durationMs: 38,
  });
  console.log(JSON.stringify(buildOverviewReport(store, siteId), null, 2));
  store.close();
} else if (command === 'check') {
  const errRate = querySemanticMetric(store, 'ai_fetch_error_rate', siteId, 24).data as {
    total: number;
    errors: number;
    errorRate: number;
  };
  const overview = buildOverviewReport(store, siteId, 24);
  console.log(JSON.stringify({ siteId, aiFetchErrorRate: errRate, aiReadinessIssues: overview.aiReadinessIssues }, null, 2));
  store.close();
  if (errRate.errorRate > 0.1) {
    process.exitCode = 1;
  }
} else if (command === 'self-test') {
  try {
    console.log(recordSelfTest(store, getArgFlag('--trace') ?? '', getArgFlag('--tool') ?? 'Other', getArgFlag('--note') ?? ''));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exitCode = 1;
  }
  store.close();
} else if (command === 'set-limit') {
  const siteId = getArgFlag('--site') ?? '';
  const events = Number(getArgFlag('--events'));
  if (!store.getSite(siteId) || !Number.isInteger(events) || events < 1) {
    console.error('Usage: set-limit --site <siteId> --events <monthly events>');
    process.exitCode = 1;
  } else {
    const quota = eventQuotaFor(store.db);
    quota.setLimit(siteId, events);
    console.log(`${siteId}: ${quota.usedThisMonth(siteId).toLocaleString('en-US')} of ${events.toLocaleString('en-US')} events used this month`);
  }
  store.close();
} else if (command === 'report-preview') {
  // Sends one site's weekly report to any address now, without subscribing it, to check how it looks
  const to = getArgFlag('--to') ?? '';
  const mailer = reportMailer();
  if (!store.getSite(siteId) || !to.includes('@') || !mailer) {
    console.error('Usage: report-preview --site <siteId> --to <email> (needs the SES settings)');
    process.exitCode = 1;
  } else {
    const report = weeklyReport(store, siteId, agenticTrends(store.db), operatorNote());
    await mailer.send(weeklyEmail(to, siteId, report, { publicUrl, unsubscribe: unsubscribeUrl(publicUrl, 'preview') }));
    console.log(`Sent the ${siteId} report to ${to}`);
  }
  store.close();
} else {
  console.error(`Unknown command: ${command}. Use: serve | mcp | sites | seed | check | self-test | set-limit | report-preview`);
  store.close();
  process.exitCode = 1;
}
