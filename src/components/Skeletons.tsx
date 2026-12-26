import React from 'react';

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-md bg-slate-200/80 dark:bg-slate-800/80 ${className}`}
    />
  );
}

export function RouteSkeleton() {
  return (
    <div className="space-y-6" role="status" aria-label="Loading page">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-2">
          <SkeletonBlock className="h-7 w-44" />
          <SkeletonBlock className="h-4 w-72 max-w-full" />
        </div>
        <SkeletonBlock className="h-10 w-36 rounded-lg" />
      </div>
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div
            key={i}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5"
          >
            <SkeletonBlock className="h-3.5 w-24" />
            <SkeletonBlock className="h-7 w-20" />
            <SkeletonBlock className="h-3 w-28" />
          </div>
        ))}
      </div>
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="flex items-center justify-between gap-4 py-1">
            <div className="flex items-center gap-3 flex-1 min-w-0">
              <SkeletonBlock className="h-8 w-8 rounded-lg shrink-0" />
              <div className="space-y-1.5 flex-1 min-w-0">
                <SkeletonBlock className="h-4 w-48 max-w-[70%]" />
                <SkeletonBlock className="h-3 w-32 max-w-[50%]" />
              </div>
            </div>
            <SkeletonBlock className="h-4 w-16 hidden sm:block shrink-0" />
          </div>
        ))}
      </div>
    </div>
  );
}

export function TableRowSkeleton({ rows = 4 }: { rows?: number }) {
  return (
    <div className="divide-y divide-slate-200 dark:divide-slate-800" role="status" aria-label="Loading items">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-5 py-3.5 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 flex-1 min-w-0">
            <SkeletonBlock className="h-4 w-4 rounded shrink-0" />
            <div className="space-y-1.5 flex-1 min-w-0">
              <SkeletonBlock className="h-4 w-52 max-w-[75%]" />
              <SkeletonBlock className="h-3 w-32 max-w-[45%]" />
            </div>
          </div>
          <SkeletonBlock className="h-3.5 w-20 hidden md:block shrink-0" />
          <SkeletonBlock className="h-3.5 w-14 hidden sm:block shrink-0" />
        </div>
      ))}
    </div>
  );
}

export function AuthScreenSkeleton() {
  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col" role="status" aria-label="Loading DocuMind AI">
      <div className="h-16 px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between">
        <SkeletonBlock className="h-5 w-32" />
        <SkeletonBlock className="h-8 w-20 rounded-lg" />
      </div>
      <div className="flex-1 p-6 sm:p-10 max-w-6xl w-full mx-auto">
        <RouteSkeleton />
      </div>
    </div>
  );
}
