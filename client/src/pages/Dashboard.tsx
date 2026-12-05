import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import {
  FileText,
  BookOpen,
  CheckCircle2,
  Layers,
  ChevronRight,
  Flame,
} from 'lucide-react';
import { articlesApi, activityApi } from '../lib/api';
import { cn } from '../lib/utils';
import type { DashboardStats, ActivityLog } from '../types';

// ─── Skeleton helpers ──────────────────────────────────────────────────────────
function StatCardSkeleton() {
  return (
    <div className="bg-card border border-border rounded-lg p-4 animate-pulse">
      <div className="flex items-center justify-between mb-3">
        <div className="w-8 h-8 rounded-md bg-muted" />
        <div className="w-16 h-4 rounded bg-muted" />
      </div>
      <div className="w-12 h-7 rounded bg-muted mb-1" />
      <div className="w-24 h-3 rounded bg-muted" />
    </div>
  );
}

// ─── Stat Card ────────────────────────────────────────────────────────────────
interface StatCardProps {
  label: string;
  value: number | undefined;
  icon: React.ReactNode;
  to: string;
  accent?: string;
  description?: string;
}

function StatCard({ label, value, icon, to, accent = 'text-primary', description }: StatCardProps) {
  const navigate = useNavigate();
  return (
    <button
      onClick={() => navigate(to)}
      className="bg-card border border-border rounded-lg p-4 text-left hover:border-primary/40 hover:bg-accent/30 transition-all duration-200 group w-full"
    >
      <div className="flex items-center justify-between mb-3">
        <div className={cn('p-2 rounded-md bg-muted', accent)}>
          {icon}
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary transition-colors" />
      </div>
      <div className={cn('text-2xl font-bold tabular-nums', accent)}>
        {value ?? '—'}
      </div>
      <div className="text-sm text-muted-foreground mt-0.5">{label}</div>
      {description && (
        <div className="text-xs text-muted-foreground/60 mt-1">{description}</div>
      )}
    </button>
  );
}

const DAY_MS = 24 * 60 * 60 * 1000;

function localDateKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function dateAtLocalNoon(dateKey: string) {
  return new Date(`${dateKey}T12:00:00`);
}

function ReadingActivity({ logs, loading }: { logs: ActivityLog[]; loading: boolean }) {
  const today = new Date();
  const todayKey = localDateKey(today);
  const counts = new Map<string, number>();
  for (const log of logs) {
    const key = localDateKey(new Date(log.timestamp));
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  let streak = 0;
  const yesterday = new Date(today.getTime() - DAY_MS);
  let cursor = counts.has(todayKey) ? today : yesterday;
  while (counts.has(localDateKey(cursor))) {
    streak += 1;
    cursor = new Date(cursor.getTime() - DAY_MS);
  }

  let bestStreak = 0;
  let runningStreak = 0;
  let previousDay = -1;
  const sortedDays = [...counts.keys()].sort();
  for (const key of sortedDays) {
    const day = dateAtLocalNoon(key).getTime();
    runningStreak = previousDay >= 0 && day - previousDay === DAY_MS ? runningStreak + 1 : 1;
    bestStreak = Math.max(bestStreak, runningStreak);
    previousDay = day;
  }

  const yearCounts = [...counts].filter(([key]) => dateAtLocalNoon(key).getFullYear() === today.getFullYear());
  const weekdayCounts = Array.from({ length: 7 }, () => 0);
  for (const [key, count] of yearCounts) weekdayCounts[dateAtLocalNoon(key).getDay()] += count;
  const mostActiveWeekday = weekdayCounts.indexOf(Math.max(...weekdayCounts));
  const mostActiveCount = weekdayCounts[mostActiveWeekday];
  const activityTotal = yearCounts.reduce((sum, [, count]) => sum + count, 0);

  const gridEnd = new Date(today.getTime());
  gridEnd.setHours(12, 0, 0, 0);
  const daysSinceJanuaryFirst = Math.floor((gridEnd.getTime() - new Date(gridEnd.getFullYear(), 0, 1, 12).getTime()) / DAY_MS);
  const daysToSunday = new Date(gridEnd.getFullYear(), 0, 1, 12).getDay();
  const gridStart = new Date(gridEnd.getTime() - (daysSinceJanuaryFirst + daysToSunday) * DAY_MS);
  const cells = Array.from({ length: Math.ceil((gridEnd.getTime() - gridStart.getTime()) / DAY_MS) + 1 }, (_, index) => {
    const date = new Date(gridStart.getTime() + index * DAY_MS);
    const key = localDateKey(date);
    const count = counts.get(key) ?? 0;
    const level = count === 0 ? 0 : count === 1 ? 1 : count <= 3 ? 2 : count <= 6 ? 3 : 4;
    return { date, key, count, level };
  });
  const weeks: typeof cells[] = [];
  for (let index = 0; index < cells.length; index += 7) weeks.push(cells.slice(index, index + 7));
  const monthPositions = Array.from({ length: 12 }, (_, month) => {
    const first = new Date(today.getFullYear(), month, 1, 12);
    const weekIndex = Math.floor((first.getTime() - gridStart.getTime()) / DAY_MS / 7);
    return { label: first.toLocaleDateString(undefined, { month: 'short' }), weekIndex };
  });

  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Flame className="h-5 w-5 text-orange-400" />
            <h2 className="text-base font-semibold">Reading streak</h2>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">Keep showing up for a little reading every day.</p>
        </div>
        <div className="rounded-full border border-green-500/20 bg-green-500/10 px-3 py-1 text-xs font-medium text-green-400">
          {activityTotal} reads this year
        </div>
      </div>

      <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="text-2xl font-bold tabular-nums">{loading ? '—' : streak} <span className="text-sm font-medium text-muted-foreground">days</span></p>
          <p className="mt-1 text-xs text-muted-foreground">Current streak</p>
        </div>
        <div className="rounded-lg bg-muted/50 p-3">
          <p className="text-2xl font-bold tabular-nums">{loading ? '—' : bestStreak} <span className="text-sm font-medium text-muted-foreground">days</span></p>
          <p className="mt-1 text-xs text-muted-foreground">Longest streak</p>
        </div>
        <div className="col-span-2 rounded-lg bg-muted/50 p-3 sm:col-span-1">
          <p className="text-lg font-bold">{loading || !mostActiveCount ? '—' : new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(dateAtLocalNoon(`2024-01-${String(mostActiveWeekday + 1).padStart(2, '0')}`))}</p>
          <p className="mt-1 text-xs text-muted-foreground">Most active day · {loading ? '—' : mostActiveCount} reads</p>
        </div>
      </div>

      <div className="mt-6">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="text-sm font-medium">Reading activity</h3>
          <span className="text-xs text-muted-foreground">{today.getFullYear()}</span>
        </div>
        <div className="pb-1">
          <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
            <div className="col-start-1 row-start-1 grid text-[9px] leading-none text-muted-foreground" style={{ gridColumn: `1 / span ${weeks.length}`, gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))` }}>
              {monthPositions.map(({ label, weekIndex }, index) => <span key={label} style={{ gridColumn: `${weekIndex + 1} / span ${index < 11 ? Math.max(1, monthPositions[index + 1].weekIndex - weekIndex) : Math.max(1, weeks.length - weekIndex)}` }}>{label}</span>)}
            </div>
            <div className="col-start-1 row-start-2 grid gap-x-px gap-y-[3px]" style={{ gridColumn: `1 / span ${weeks.length}`, gridTemplateColumns: `repeat(${weeks.length}, minmax(0, 1fr))`, gridTemplateRows: 'repeat(7, minmax(0, 1fr))', gridAutoFlow: 'column' }}>
              {weeks.flatMap((week, weekIndex) => Array.from({ length: 7 }, (_, dayIndex) => {
                const cell = week[dayIndex];
                if (!cell || cell.date > today || cell.date.getFullYear() !== today.getFullYear()) return <span key={`${weekIndex}-${dayIndex}`} />;
                const colors = ['bg-muted', 'bg-green-900', 'bg-green-700', 'bg-green-500', 'bg-lime-400'];
                return <span key={cell.key} title={`${cell.count} ${cell.count === 1 ? 'read' : 'reads'} on ${cell.date.toLocaleDateString()}`} aria-label={`${cell.count} reads on ${cell.date.toLocaleDateString()}`} className={cn('aspect-square w-full rounded-[2px]', colors[cell.level])} />;
              }))}
            </div>
          </div>
        </div>
        <div className="mt-2 flex items-center justify-end gap-1.5 text-[10px] text-muted-foreground">
          <span>Less</span>
          {['bg-muted', 'bg-green-900', 'bg-green-700', 'bg-green-500', 'bg-lime-400'].map((color) => <span key={color} className={cn('h-2.5 w-2.5 rounded-[2px]', color)} />)}
          <span>More</span>
        </div>
      </div>
      <p className="mt-2 text-[11px] text-muted-foreground">Based on articles you marked as read. Days start at midnight in your local time.</p>
    </section>
  );
}

// ─── Main Dashboard Page ──────────────────────────────────────────────────────
export default function Dashboard() {
  const { data: statsData, isLoading: statsLoading } = useQuery({
    queryKey: ['stats'],
    queryFn: () => articlesApi.getStats(),
  });

  const { data: readingLogs = [], isLoading: readingActivityLoading } = useQuery({
    queryKey: ['activity', 'reading-year'],
    queryFn: async () => {
      const dateFrom = new Date(Date.now() - 366 * DAY_MS).toISOString();
      const firstPage = await activityApi.list({ action: 'article.read', dateFrom, limit: 200 });
      const pages = await Promise.all(Array.from({ length: Math.max(0, firstPage.pagination.pages - 1) }, (_, index) =>
        activityApi.list({ action: 'article.read', dateFrom, limit: 200, page: index + 2 }),
      ));
      return [...firstPage.data, ...pages.flatMap((page) => page.data)];
    },
  });

  const stats: DashboardStats | undefined = statsData?.data;
  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-8">
      <ReadingActivity logs={readingLogs} loading={readingActivityLoading} />

      {/* ── Stats Row ──────────────────────────────────────────────────────── */}
      <section>
        {statsLoading ? (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {Array.from({ length: 6 }).map((_, i) => (
              <StatCardSkeleton key={i} />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <StatCard
              label="Total Articles"
              value={stats?.total}
              icon={<FileText className="w-4 h-4" />}
              to="/articles"
              accent="text-foreground"
            />
            <StatCard
              label="Unread"
              value={stats?.unread}
              icon={<BookOpen className="w-4 h-4" />}
              to="/articles?isRead=false"
              accent="text-primary"
            />
            <StatCard
              label="Read"
              value={stats?.read}
              icon={<CheckCircle2 className="w-4 h-4" />}
              to="/articles?isRead=true"
              accent="text-green-400"
            />
            <StatCard
              label="Topics"
              value={stats?.topics}
              icon={<Layers className="w-4 h-4" />}
              to="/topics"
              accent="text-blue-400"
            />
          </div>
        )}
      </section>

    </div>
  );
}
