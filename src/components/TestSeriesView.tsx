import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import {
  ArrowLeft,
  Award,
  Search,
  X,
  RefreshCw,
  Clock,
  FileText,
  Radio,
  Calendar,
  BookOpen,
  Layers,
  CheckCircle2,
  Play,
  AlertCircle,
  ChevronRight,
  History,
  Bell
} from 'lucide-react';
import type {
  TestCategory,
  TestSeriesPackage,
  PackageTabsResponse,
  CourseTestItem,
  LocalTestAttemptRecord
} from '../types.ts';
import { formatDateTime } from '../utils/helpers.ts';
import { loadLocalAttempts } from './TestPlayerModal.tsx';
import { apiClient, getApiErrorMessage } from '../utils/apiClient.ts';

interface TestSeriesViewProps {
  sessionId?: string;
  onBackToHome: () => void;
  onStartTest: (test: CourseTestItem, mode?: 'instructions' | 'solution') => void;
  attemptsVersion?: number;
}

type TestHubTab = 'series' | 'live' | 'daily' | 'pyq' | 'chapter' | 'sectional' | 'attempted';

interface BoardItem {
  id: string;
  name: string;
  logo?: string;
  exams?: Array<{ id: string; name: string; paperCount?: number; firstYear?: number; lastYear?: number }>;
}

interface SubjectItem {
  id: string;
  name: string;
  testCount?: number;
}

interface SectionItem {
  id: string;
  name: string;
  questions?: number;
  minutes?: number;
  testCount?: number;
  freeCount?: number;
}

const HUB_TABS: Array<{ id: TestHubTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'series', label: 'Test Series', icon: Award },
  { id: 'live', label: 'Live Tests', icon: Radio },
  { id: 'daily', label: 'Daily Quiz', icon: Calendar },
  { id: 'pyq', label: 'PYQ Papers', icon: FileText },
  { id: 'chapter', label: 'Chapter Tests', icon: BookOpen },
  { id: 'sectional', label: 'Sectional', icon: Layers },
  { id: 'attempted', label: 'Attempted', icon: History }
];

export const TestSeriesView: React.FC<TestSeriesViewProps> = ({
  sessionId,
  onBackToHome,
  onStartTest,
  attemptsVersion = 0
}) => {
  const [activeTab, setActiveTab] = useState<TestHubTab>('series');

  // All Test Series packages
  const [categories, setCategories] = useState<TestCategory[]>([]);
  const [selectedCatId, setSelectedCatId] = useState<string>('');
  const [packages, setPackages] = useState<TestSeriesPackage[]>([]);
  const [loadingPackages, setLoadingPackages] = useState<boolean>(false);
  const [pkgSearch, setPkgSearch] = useState<string>('');
  const [packagesError, setPackagesError] = useState<string | null>(null);

  // Selected package drill-down
  const [activePackage, setActivePackage] = useState<TestSeriesPackage | null>(null);
  const [pkgMeta, setPkgMeta] = useState<PackageTabsResponse | null>(null);
  const [pkgTag, setPkgTag] = useState<string>('all');
  const [pkgType, setPkgType] = useState<string>('all');
  const [pkgStage, setPkgStage] = useState<{ stage?: string; kind?: string }>({});
  const [pkgQuery, setPkgQuery] = useState<string>('');
  const [pkgTests, setPkgTests] = useState<CourseTestItem[]>([]);
  const [pkgTotal, setPkgTotal] = useState<number>(0);
  const [pkgHasMore, setPkgHasMore] = useState<boolean>(false);
  const [loadingPkgTests, setLoadingPkgTests] = useState<boolean>(false);

  // Live tests
  const [liveTests, setLiveTests] = useState<{ live: CourseTestItem[]; upcoming: CourseTestItem[]; previous: CourseTestItem[] }>({
    live: [],
    upcoming: [],
    previous: []
  });
  const [loadingLive, setLoadingLive] = useState<boolean>(false);
  const [registeringId, setRegisteringId] = useState<string | null>(null);

  // Daily Quiz
  const [quizDate, setQuizDate] = useState<string>(new Date().toISOString().slice(0, 10));
  const [dailyQuizzes, setDailyQuizzes] = useState<CourseTestItem[]>([]);
  const [loadingDaily, setLoadingDaily] = useState<boolean>(false);

  // PYQ
  const [pyqBoards, setPyqBoards] = useState<BoardItem[]>([]);
  const [selectedPyqBoardId, setSelectedPyqBoardId] = useState<string>('');
  const [selectedPyqExam, setSelectedPyqExam] = useState<{ id: string; name: string } | null>(null);
  const [pyqPapers, setPyqPapers] = useState<CourseTestItem[]>([]);
  const [pyqTotal, setPyqTotal] = useState<number>(0);
  const [pyqHasMore, setPyqHasMore] = useState<boolean>(false);
  const [pyqQuery, setPyqQuery] = useState<string>('');
  const [loadingPyq, setLoadingPyq] = useState<boolean>(false);

  // Chapter Tests
  const [chBoards, setChBoards] = useState<BoardItem[]>([]);
  const [chBoardId, setChBoardId] = useState<string>('');
  const [chSubjects, setChSubjects] = useState<SubjectItem[]>([]);
  const [chSubjectId, setChSubjectId] = useState<string>('');
  const [chTests, setChTests] = useState<CourseTestItem[]>([]);
  const [chTotal, setChTotal] = useState<number>(0);
  const [chHasMore, setChHasMore] = useState<boolean>(false);
  const [chQuery, setChQuery] = useState<string>('');
  const [loadingCh, setLoadingCh] = useState<boolean>(false);

  // Sectional Tests
  const [secBoards, setSecBoards] = useState<BoardItem[]>([]);
  const [secBoardId, setSecBoardId] = useState<string>('');
  const [secSections, setSecSections] = useState<SectionItem[]>([]);
  const [selectedSection, setSelectedSection] = useState<SectionItem | null>(null);
  const [secTests, setSecTests] = useState<CourseTestItem[]>([]);
  const [secTotal, setSecTotal] = useState<number>(0);
  const [secHasMore, setSecHasMore] = useState<boolean>(false);
  const [loadingSec, setLoadingSec] = useState<boolean>(false);

  // Attempted
  const [attemptedServer, setAttemptedServer] = useState<CourseTestItem[]>([]);
  const [loadingAttempted, setLoadingAttempted] = useState<boolean>(false);
  const [localAttempts, setLocalAttempts] = useState<LocalTestAttemptRecord[]>([]);

  const headers = useMemo(() => {
    const h: Record<string, string> = {};
    if (sessionId) h['X-Session-Id'] = sessionId;
    return h;
  }, [sessionId]);

  useEffect(() => {
    setLocalAttempts(loadLocalAttempts());
  }, [attemptsVersion, activeTab]);

  const localAttemptMap = useMemo(() => {
    const map = new Map<string, LocalTestAttemptRecord>();
    for (const a of localAttempts) map.set(a.seriesId, a);
    return map;
  }, [localAttempts]);

  const categoriesLoadedRef = useRef(false);
  const liveLoadedRef = useRef(false);

  // Load categories & packages
  const fetchPackages = useCallback(async (catId = '') => {
    setLoadingPackages(true);
    setPackagesError(null);
    try {
      const qs = catId ? `?main_cat_id=${encodeURIComponent(catId)}` : '';
      const needCats = !categoriesLoadedRef.current;
      const [catRes, pkgRes] = await Promise.all([
        needCats ? apiClient.get<{ categories?: TestCategory[] }>('/api/tests/categories', { headers }).catch(() => null) : Promise.resolve(null),
        apiClient.get<{ packages?: TestSeriesPackage[]; error?: string }>(`/api/tests/packages${qs}`, { headers })
      ]);
      if (catRes?.data?.categories && Array.isArray(catRes.data.categories)) {
        setCategories(catRes.data.categories);
        categoriesLoadedRef.current = true;
      }
      setPackages(Array.isArray(pkgRes.data?.packages) ? pkgRes.data.packages : []);
    } catch (e: unknown) {
      setPackagesError(getApiErrorMessage(e, 'Could not load test series packages.'));
    } finally {
      setLoadingPackages(false);
    }
  }, [headers]);

  useEffect(() => {
    void fetchPackages(selectedCatId);
  }, [selectedCatId, fetchPackages]);

  // Package drill-down loaders
  const fetchPackageTests = useCallback(
    async (
      pkg: TestSeriesPackage,
      opts: { start?: number; append?: boolean; customTag?: string; type?: string; stage?: string; kind?: string; q?: string } = {}
    ) => {
      setLoadingPkgTests(true);
      try {
        const res = await apiClient.post<{ tests?: CourseTestItem[]; total?: number; hasMore?: boolean }>(
          `/api/tests/package/${encodeURIComponent(pkg.id)}/series`,
          {
            start: opts.start ?? 0,
            limit: 25,
            customTag: opts.customTag ?? pkgTag,
            type: opts.type ?? pkgType,
            stage: opts.stage ?? pkgStage.stage,
            kind: opts.kind ?? pkgStage.kind,
            q: opts.q ?? pkgQuery,
            testType: 'test-series'
          },
          { headers }
        );
        const json = res.data || {};
        const rows = Array.isArray(json?.tests) ? json.tests : [];
        setPkgTests((prev) => (opts.append ? [...prev, ...rows] : rows));
        setPkgTotal(Number(json?.total ?? rows.length) || 0);
        setPkgHasMore(Boolean(json?.hasMore));
      } finally {
        setLoadingPkgTests(false);
      }
    },
    [headers, pkgTag, pkgType, pkgStage, pkgQuery]
  );

  const openPackage = async (pkg: TestSeriesPackage) => {
    setActivePackage(pkg);
    setPkgMeta(null);
    setPkgTag('all');
    setPkgType('all');
    setPkgStage({});
    setPkgQuery('');
    setPkgTests([]);
    setPkgTotal(0);
    setLoadingPkgTests(true);
    try {
      const [metaRes] = await Promise.all([
        apiClient.get<PackageTabsResponse>(`/api/tests/package/${encodeURIComponent(pkg.id)}/tabs`, { headers }).catch(() => null),
        fetchPackageTests(pkg, { start: 0, append: false, customTag: 'all', type: 'all', q: '' })
      ]);
      if (metaRes?.data) {
        setPkgMeta(metaRes.data);
      }
    } finally {
      setLoadingPkgTests(false);
    }
  };

  // Live tests loader
  const fetchLive = useCallback(async () => {
    setLoadingLive(true);
    liveLoadedRef.current = true;
    try {
      const res = await apiClient.get<{ live?: CourseTestItem[]; upcoming?: CourseTestItem[]; previous?: CourseTestItem[] }>(
        '/api/tests/live',
        { headers }
      );
      const json = res.data || {};
      setLiveTests({
        live: Array.isArray(json?.live) ? json.live : [],
        upcoming: Array.isArray(json?.upcoming) ? json.upcoming : [],
        previous: Array.isArray(json?.previous) ? json.previous : []
      });
    } finally {
      setLoadingLive(false);
    }
  }, [headers]);

  const handleToggleRegister = async (test: CourseTestItem) => {
    if (!sessionId) return;
    setRegisteringId(test.id);
    try {
      const endpoint = test.isRegistered ? '/api/tests/live/unregister' : '/api/tests/live/register';
      await apiClient.post(endpoint, { seriesId: test.seriesId || test.id }, { headers });
      void fetchLive();
    } finally {
      setRegisteringId(null);
    }
  };

  // Daily Quiz loader
  const fetchDaily = useCallback(async (date: string) => {
    setLoadingDaily(true);
    try {
      const res = await apiClient.get<{ quizzes?: CourseTestItem[] }>(
        `/api/tests/daily-quiz?date=${encodeURIComponent(date)}`,
        { headers }
      );
      setDailyQuizzes(Array.isArray(res.data?.quizzes) ? res.data.quizzes : []);
    } finally {
      setLoadingDaily(false);
    }
  }, [headers]);

  // PYQ loaders
  const fetchPyqBoards = useCallback(async () => {
    setLoadingPyq(true);
    try {
      const res = await apiClient.get<{ boards?: BoardItem[] }>('/api/tests/pyq', { headers });
      const boards = Array.isArray(res.data?.boards) ? res.data.boards : [];
      setPyqBoards(boards);
      if (boards.length > 0 && !selectedPyqBoardId) {
        setSelectedPyqBoardId(boards[0].id);
      }
    } finally {
      setLoadingPyq(false);
    }
  }, [headers, selectedPyqBoardId]);

  const fetchPyqPapers = useCallback(
    async (examId: string, start = 0, append = false, q = pyqQuery) => {
      setLoadingPyq(true);
      try {
        const qs = new URLSearchParams({ examId, start: String(start), limit: '25' });
        if (q.trim()) qs.set('q', q.trim());
        const res = await apiClient.get<{ tests?: CourseTestItem[]; total?: number; hasMore?: boolean }>(
          `/api/tests/pyq/papers?${qs.toString()}`,
          { headers }
        );
        const json = res.data || {};
        const rows = Array.isArray(json?.tests) ? json.tests : [];
        setPyqPapers((prev) => (append ? [...prev, ...rows] : rows));
        setPyqTotal(Number(json?.total ?? rows.length) || 0);
        setPyqHasMore(Boolean(json?.hasMore));
      } finally {
        setLoadingPyq(false);
      }
    },
    [headers, pyqQuery]
  );

  // Chapter loaders
  const fetchChapterMetaAndList = useCallback(
    async (mainCatId = '', subjectId = '', start = 0, append = false, q = chQuery) => {
      setLoadingCh(true);
      try {
        const qs = new URLSearchParams({ start: String(start), limit: '25' });
        if (mainCatId) qs.set('mainCategoryId', mainCatId);
        if (subjectId) qs.set('subjectId', subjectId);
        if (q.trim()) qs.set('q', q.trim());

        const [metaRes, listRes] = await Promise.all([
          !append && start === 0
            ? apiClient.get<{ boards?: BoardItem[]; subjects?: SubjectItem[]; mainCategoryId?: string }>(
                `/api/tests/chapter${mainCatId ? `?mainCategoryId=${encodeURIComponent(mainCatId)}` : ''}`,
                { headers }
              ).catch(() => null)
            : Promise.resolve(null),
          apiClient.get<{ tests?: CourseTestItem[]; total?: number; hasMore?: boolean }>(
            `/api/tests/chapter/list?${qs.toString()}`,
            { headers }
          )
        ]);
        if (metaRes?.data) {
          const mj = metaRes.data;
          if (Array.isArray(mj.boards)) setChBoards(mj.boards);
          if (Array.isArray(mj.subjects)) setChSubjects(mj.subjects);
          if (!mainCatId && mj.mainCategoryId) setChBoardId(String(mj.mainCategoryId));
        }
        const lj = listRes.data || {};
        const rows = Array.isArray(lj?.tests) ? lj.tests : [];
        setChTests((prev) => (append ? [...prev, ...rows] : rows));
        setChTotal(Number(lj?.total ?? rows.length) || 0);
        setChHasMore(Boolean(lj?.hasMore));
      } finally {
        setLoadingCh(false);
      }
    },
    [headers, chQuery]
  );

  // Sectional loaders
  const fetchSectionalMeta = useCallback(async (mainCatId = '') => {
    setLoadingSec(true);
    try {
      const res = await apiClient.get<{ boards?: BoardItem[]; sections?: SectionItem[]; mainCategoryId?: string }>(
        `/api/tests/sectional${mainCatId ? `?mainCategoryId=${encodeURIComponent(mainCatId)}` : ''}`,
        { headers }
      );
      const json = res.data || {};
      if (Array.isArray(json.boards)) setSecBoards(json.boards);
      if (Array.isArray(json.sections)) setSecSections(json.sections);
      if (!mainCatId && json.mainCategoryId) setSecBoardId(String(json.mainCategoryId));
    } finally {
      setLoadingSec(false);
    }
  }, [headers]);

  const fetchSectionalRows = useCallback(async (mainCatId: string, sectionId: string, start = 0, append = false) => {
    setLoadingSec(true);
    try {
      const qs = new URLSearchParams({ mainCategoryId: mainCatId, sectionId, start: String(start), limit: '25' });
      const res = await apiClient.get<{ tests?: CourseTestItem[]; total?: number; hasMore?: boolean }>(
        `/api/tests/sectional/tests?${qs.toString()}`,
        { headers }
      );
      const json = res.data || {};
      const rows = Array.isArray(json.tests) ? json.tests : [];
      setSecTests((prev) => (append ? [...prev, ...rows] : rows));
      setSecTotal(Number(json?.total ?? rows.length) || 0);
      setSecHasMore(Boolean(json?.hasMore));
    } finally {
      setLoadingSec(false);
    }
  }, [headers]);

  // Attempted loader
  const fetchAttempted = useCallback(async () => {
    setLoadingAttempted(true);
    try {
      const res = await apiClient.get<{ tests?: CourseTestItem[] }>('/api/tests/attempted', { headers });
      setAttemptedServer(Array.isArray(res.data?.tests) ? res.data.tests : []);
    } finally {
      setLoadingAttempted(false);
    }
  }, [headers]);

  useEffect(() => {
    if (activeTab === 'live' && !liveLoadedRef.current) void fetchLive();
    if (activeTab === 'daily') void fetchDaily(quizDate);
    if (activeTab === 'pyq' && pyqBoards.length === 0) void fetchPyqBoards();
    if (activeTab === 'chapter' && chBoards.length === 0) void fetchChapterMetaAndList('', '');
    if (activeTab === 'sectional' && secBoards.length === 0) void fetchSectionalMeta('');
    if (activeTab === 'attempted') void fetchAttempted();
  }, [activeTab, quizDate, fetchLive, fetchDaily, fetchPyqBoards, fetchChapterMetaAndList, fetchSectionalMeta, fetchAttempted, pyqBoards.length, chBoards.length, secBoards.length]);

  const filteredPackages = useMemo(() => {
    if (!pkgSearch.trim()) return packages;
    const q = pkgSearch.toLowerCase().trim();
    return packages.filter((p) => p.name.toLowerCase().includes(q) || (p.customTag || '').toLowerCase().includes(q));
  }, [packages, pkgSearch]);

  const activePyqBoard = pyqBoards.find((b) => b.id === selectedPyqBoardId) || pyqBoards[0];

  const renderTestRow = (test: CourseTestItem, extra?: React.ReactNode) => {
    const localAtt = localAttemptMap.get(test.seriesId || test.id);
    const attempted = Boolean(test.isAttempted || localAtt);
    const displayScore = localAtt ? `${localAtt.score}/${localAtt.totalMarks}` : test.bestScore !== null && test.bestScore !== undefined ? String(test.bestScore) : null;
    const metaParts = [
      test.questions > 0 ? `${test.questions} Qs` : '',
      test.marks > 0 ? `${test.marks} Marks` : '',
      test.durationMins > 0 ? `${test.durationMins} mins` : '',
      test.year ? String(test.year) : ''
    ].filter(Boolean);

    return (
      <div
        key={test.id}
        className="bg-[#0d0f15] hover:bg-[#12151f] border border-white/[0.07] rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 transition-colors"
      >
        <div className="flex items-start gap-3.5 min-w-0 flex-1">
          <div
            className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 border ${
              attempted
                ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-400'
                : 'bg-blue-500/10 border-blue-500/25 text-blue-400'
            }`}
          >
            {attempted ? <CheckCircle2 className="w-5 h-5" /> : <Award className="w-5 h-5" />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold text-white leading-snug">{test.title}</h4>
              {test.isFree && (
                <span className="text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                  Free
                </span>
              )}
              {test.customTag && (
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/[0.06] text-zinc-300">
                  {test.customTag}
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-400 mt-1 tabular-nums">
              <span>{metaParts.join(' • ') || 'Mock Test'}</span>
              {test.isBilingual && <span className="text-amber-300/90">EN/HI</span>}
              {displayScore && (
                <span className="text-emerald-400 font-semibold">Score: {displayScore}</span>
              )}
              {test.liveFrom && test.testType === 'live-test' && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="w-3 h-3" /> {formatDateTime(test.liveFrom)}
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 self-end sm:self-center">
          {extra}
          <button
            onClick={() => onStartTest(test, 'solution')}
            className="px-3 py-2 rounded-xl bg-[#161923] hover:bg-[#1f2433] text-zinc-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1.5"
          >
            <BookOpen className="w-3.5 h-3.5 text-blue-400" />
            <span>Solutions</span>
          </button>
          <button
            onClick={() => onStartTest({ ...test, packageId: activePackage?.id || test.packageId }, 'instructions')}
            className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-100 text-[#06070a] text-xs font-bold inline-flex items-center gap-1.5"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>{attempted ? 'Reattempt' : 'Start Test'}</span>
          </button>
        </div>
      </div>
    );
  };

  // PACKAGE DRILL-DOWN VIEW
  if (activePackage) {
    return (
      <div className="w-full min-w-0 pb-16">
        <header className="sticky top-0 z-40 w-full nav-glass mb-5">
          <div className="max-w-5xl mx-auto px-3 sm:px-6 h-14 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                onClick={() => setActivePackage(null)}
                className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/[0.06] shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h1 className="text-sm sm:text-base font-semibold text-white truncate">
                  {activePackage.name}
                </h1>
                <p className="text-[11px] text-zinc-400 truncate">
                  {pkgTotal > 0 ? `${pkgTotal} tests available` : `${activePackage.testCount} tests`}
                </p>
              </div>
            </div>
            <button
              onClick={() => void fetchPackageTests(activePackage, { start: 0, append: false })}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/[0.06]"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loadingPkgTests ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </header>

        <div className="max-w-5xl mx-auto px-3 sm:px-6 space-y-4">
          {/* Search + Type Filter */}
          <div className="flex flex-col sm:flex-row gap-2.5">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pkgQuery}
                onChange={(e) => setPkgQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void fetchPackageTests(activePackage, { start: 0, append: false, q: pkgQuery });
                }}
                placeholder="Search tests in this series..."
                className="w-full bg-[#0d0f15] border border-white/[0.08] text-white text-xs sm:text-sm rounded-xl pl-10 pr-16 py-2.5 placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
              />
              {pkgQuery && (
                <button
                  onClick={() => {
                    setPkgQuery('');
                    void fetchPackageTests(activePackage, { start: 0, append: false, q: '' });
                  }}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>
            <button
              onClick={() => void fetchPackageTests(activePackage, { start: 0, append: false, q: pkgQuery })}
              className="px-4 py-2.5 rounded-xl bg-white text-[#06070a] text-xs font-bold shrink-0"
            >
              Search
            </button>
          </div>

          {/* Stage Sections */}
          {pkgMeta && pkgMeta.sections.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto hide-scroll pb-0.5">
              <button
                onClick={() => {
                  setPkgStage({});
                  void fetchPackageTests(activePackage, { start: 0, append: false, stage: undefined, kind: undefined });
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                  !pkgStage.stage ? 'bg-blue-500 text-white' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                }`}
              >
                All Sections
              </button>
              {pkgMeta.sections.map((sec) => {
                const isSel = pkgStage.stage === sec.stage && pkgStage.kind === sec.kind;
                return (
                  <button
                    key={`${sec.stage}_${sec.kind}`}
                    onClick={() => {
                      setPkgStage({ stage: sec.stage, kind: sec.kind });
                      void fetchPackageTests(activePackage, { start: 0, append: false, stage: sec.stage, kind: sec.kind });
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold capitalize whitespace-nowrap shrink-0 ${
                      isSel ? 'bg-blue-500 text-white' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                    }`}
                  >
                    {sec.stage} {sec.kind} ({sec.count})
                  </button>
                );
              })}
            </div>
          )}

          {/* Custom Tags */}
          {pkgMeta && pkgMeta.tabs.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto hide-scroll pb-0.5">
              <button
                onClick={() => {
                  setPkgTag('all');
                  void fetchPackageTests(activePackage, { start: 0, append: false, customTag: 'all' });
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                  pkgTag === 'all' ? 'bg-white text-[#06070a]' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                }`}
              >
                All ({activePackage.testCount})
              </button>
              {pkgMeta.tabs.map((tag) => (
                <button
                  key={tag}
                  onClick={() => {
                    setPkgTag(tag);
                    void fetchPackageTests(activePackage, { start: 0, append: false, customTag: tag });
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                    pkgTag === tag ? 'bg-white text-[#06070a]' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                  }`}
                >
                  {tag}
                </button>
              ))}
            </div>
          )}

          {/* Type filter (Full / Sectional) */}
          {pkgMeta && pkgMeta.types.length > 0 && (
            <div className="flex items-center gap-2 overflow-x-auto hide-scroll">
              <button
                onClick={() => {
                  setPkgType('all');
                  void fetchPackageTests(activePackage, { start: 0, append: false, type: 'all' });
                }}
                className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                  pkgType === 'all' ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35' : 'text-zinc-400 bg-white/[0.04]'
                }`}
              >
                All Types
              </button>
              {pkgMeta.types.map((t) => (
                <button
                  key={t.value}
                  onClick={() => {
                    setPkgType(t.value);
                    void fetchPackageTests(activePackage, { start: 0, append: false, type: t.value });
                  }}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-semibold ${
                    pkgType === t.value ? 'bg-amber-500/20 text-amber-300 border border-amber-500/35' : 'text-zinc-400 bg-white/[0.04]'
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>
          )}

          {/* Test Rows */}
          {loadingPkgTests && pkgTests.length === 0 ? (
            <div className="space-y-3">
              {[1, 2, 3, 4, 5].map((n) => (
                <div key={n} className="h-20 rounded-2xl bg-[#0d0f15] border border-white/[0.05] skel" />
              ))}
            </div>
          ) : pkgTests.length > 0 ? (
            <div className="space-y-3">
              {pkgTests.map((t) => renderTestRow(t))}
              {pkgHasMore && (
                <div className="pt-2 text-center">
                  <button
                    onClick={() => void fetchPackageTests(activePackage, { start: pkgTests.length, append: true })}
                    disabled={loadingPkgTests}
                    className="px-6 py-2.5 rounded-xl bg-[#151822] hover:bg-[#1e2230] border border-white/10 text-zinc-200 text-xs font-semibold"
                  >
                    {loadingPkgTests ? 'Loading...' : `Load More (${pkgTests.length}/${pkgTotal})`}
                  </button>
                </div>
              )}
            </div>
          ) : (
            <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-12 text-center">
              <Award className="w-8 h-8 text-zinc-500 mx-auto mb-2" />
              <p className="text-sm font-semibold text-white">No tests found</p>
              <p className="text-xs text-zinc-400 mt-1">Try switching the tab or clearing your search filter.</p>
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="w-full min-w-0 pb-16">
      {/* Header */}
      <header className="sticky top-0 z-40 w-full nav-glass">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              onClick={onBackToHome}
              className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/[0.06] shrink-0"
              aria-label="Back to batches"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-sm sm:text-base font-bold text-white truncate">
                Vidyagram Test Series
              </h1>
              <p className="text-[11px] text-zinc-400 truncate">
                Full Mocks, Live Tests, PYQs, Chapter & Sectional Tests
              </p>
            </div>
          </div>
          <button
            onClick={() => {
              if (activeTab === 'series') void fetchPackages(selectedCatId);
              if (activeTab === 'live') void fetchLive();
              if (activeTab === 'daily') void fetchDaily(quizDate);
              if (activeTab === 'attempted') void fetchAttempted();
            }}
            className="w-9 h-9 rounded-xl flex items-center justify-center text-zinc-300 hover:text-white hover:bg-white/[0.06]"
            title="Refresh"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 lg:px-8 pt-4 space-y-5">
        {/* Sub-navigation tabs */}
        <div className="flex items-center gap-2 overflow-x-auto hide-scroll pb-1">
          {HUB_TABS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setActiveTab(id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors border ${
                activeTab === id
                  ? 'bg-white text-[#06070a] border-white'
                  : 'bg-[#0d0f15] text-zinc-400 border-white/[0.07] hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{label}</span>
            </button>
          ))}
        </div>

        {/* TAB 1: ALL TEST SERIES PACKAGES */}
        {activeTab === 'series' && (
          <div className="space-y-4">
            <div className="relative">
              <Search className="w-4 h-4 text-zinc-500 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={pkgSearch}
                onChange={(e) => setPkgSearch(e.target.value)}
                placeholder="Search SSC, RRB NTPC, Group D, CGL, State Exams test series..."
                className="w-full bg-[#101218] border border-white/[0.08] text-white text-sm rounded-2xl pl-11 pr-10 py-3 placeholder:text-zinc-500 focus:outline-none focus:border-white/25"
              />
              {pkgSearch && (
                <button
                  onClick={() => setPkgSearch('')}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-zinc-500 hover:text-white"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {categories.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto hide-scroll pb-0.5">
                <button
                  onClick={() => setSelectedCatId('')}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                    selectedCatId === ''
                      ? 'bg-blue-500 text-white'
                      : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07] hover:text-white'
                  }`}
                >
                  All Exams
                </button>
                {categories.map((cat) => (
                  <button
                    key={cat.id}
                    onClick={() => setSelectedCatId(cat.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                      selectedCatId === cat.id
                        ? 'bg-blue-500 text-white'
                        : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07] hover:text-white'
                    }`}
                  >
                    {cat.name} ({cat.packageCount})
                  </button>
                ))}
              </div>
            )}

            {loadingPackages ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                  <div key={n} className="h-56 rounded-2xl bg-[#0d0f15] border border-white/[0.06] skel" />
                ))}
              </div>
            ) : packagesError ? (
              <div className="bg-[#0d0f15] border border-rose-500/25 rounded-2xl p-10 text-center">
                <AlertCircle className="w-8 h-8 text-rose-400 mx-auto mb-2" />
                <p className="text-sm font-semibold text-white mb-1">Could Not Load Test Series</p>
                <p className="text-xs text-zinc-400 mb-4">{packagesError}</p>
                <button
                  onClick={() => void fetchPackages(selectedCatId)}
                  className="px-4 py-2 rounded-xl bg-white text-[#06070a] text-xs font-bold"
                >
                  Retry
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                {filteredPackages.map((pkg, idx) => (
                  <article
                    key={pkg.id}
                    onClick={() => void openPackage(pkg)}
                    className={`front-card ${
                      idx % 2 === 0 ? 'front-card-cool' : 'front-card-warm'
                    } rounded-[20px] p-4 flex flex-col cursor-pointer`}
                  >
                    <div className="flex items-start gap-3 mb-3">
                      <div className="w-12 h-12 rounded-xl overflow-hidden bg-white/[0.06] border border-white/10 shrink-0 flex items-center justify-center">
                        {pkg.image ? (
                          <img src={pkg.image} alt={pkg.name} className="w-full h-full object-cover" referrerPolicy="no-referrer" />
                        ) : (
                          <Award className="w-6 h-6 text-blue-400" />
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          {pkg.isFree && (
                            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                              Free
                            </span>
                          )}
                          {pkg.customTag && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-white/[0.07] text-zinc-300">
                              {pkg.customTag}
                            </span>
                          )}
                        </div>
                        <h3 className="text-sm font-semibold text-white line-clamp-2 leading-snug">
                          {pkg.name}
                        </h3>
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-zinc-400 mb-3 tabular-nums">
                      <span>{pkg.testCount} Total Tests</span>
                      <span className="text-emerald-400 font-medium">{pkg.freeCount} Free</span>
                    </div>

                    {pkg.attemptPercentage > 0 && (
                      <div className="mb-3">
                        <div className="h-1.5 rounded-full bg-white/[0.08] overflow-hidden">
                          <div
                            className="h-full bg-blue-500 rounded-full"
                            style={{ width: `${Math.min(100, pkg.attemptPercentage)}%` }}
                          />
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void openPackage(pkg);
                      }}
                      className="mt-auto w-full py-2.5 rounded-xl bg-white hover:bg-zinc-100 text-[#06070a] text-xs font-bold inline-flex items-center justify-center gap-1.5"
                    >
                      <span>View Tests</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        {/* TAB 2: LIVE TESTS */}
        {activeTab === 'live' && (
          <div className="space-y-6">
            {loadingLive ? (
              <div className="space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-24 rounded-2xl bg-[#0d0f15] skel" />
                ))}
              </div>
            ) : (
              <>
                <div>
                  <h2 className="text-sm font-semibold text-rose-400 mb-3 flex items-center gap-2">
                    <Radio className="w-4 h-4" /> Live Now ({liveTests.live.length})
                  </h2>
                  {liveTests.live.length > 0 ? (
                    <div className="space-y-3">{liveTests.live.map((t) => renderTestRow(t))}</div>
                  ) : (
                    <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-6 text-xs text-zinc-400">
                      No live tests running right now. Check upcoming tests below.
                    </div>
                  )}
                </div>

                <div>
                  <h2 className="text-sm font-semibold text-amber-400 mb-3 flex items-center gap-2">
                    <Calendar className="w-4 h-4" /> Upcoming Live Tests ({liveTests.upcoming.length})
                  </h2>
                  {liveTests.upcoming.length > 0 ? (
                    <div className="space-y-3">
                      {liveTests.upcoming.map((t) =>
                        renderTestRow(
                          t,
                          sessionId ? (
                            <button
                              onClick={() => void handleToggleRegister(t)}
                              disabled={registeringId === t.id}
                              className={`px-3 py-2 rounded-xl text-xs font-semibold border inline-flex items-center gap-1.5 ${
                                t.isRegistered
                                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                              }`}
                            >
                              <Bell className="w-3.5 h-3.5" />
                              <span>{t.isRegistered ? 'Registered' : 'Register'}</span>
                            </button>
                          ) : undefined
                        )
                      )}
                    </div>
                  ) : (
                    <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-6 text-xs text-zinc-400">
                      No upcoming live tests scheduled.
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* TAB 3: DAILY QUIZ */}
        {activeTab === 'daily' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-4">
              <div>
                <h2 className="text-sm font-semibold text-white">Daily Free Quizzes</h2>
                <p className="text-xs text-zinc-400">Pick any date to practice short timed quizzes</p>
              </div>
              <input
                type="date"
                value={quizDate}
                onChange={(e) => setQuizDate(e.target.value)}
                className="bg-[#151822] border border-white/15 rounded-xl px-3 py-2 text-xs text-white focus:outline-none"
              />
            </div>

            {loadingDaily ? (
              <div className="space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-20 rounded-2xl bg-[#0d0f15] skel" />
                ))}
              </div>
            ) : dailyQuizzes.length > 0 ? (
              <div className="space-y-3">{dailyQuizzes.map((q) => renderTestRow(q))}</div>
            ) : (
              <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-10 text-center text-xs text-zinc-400">
                No quizzes found for {quizDate}. Try another date.
              </div>
            )}
          </div>
        )}

        {/* TAB 4: PYQ PAPERS */}
        {activeTab === 'pyq' && (
          <div className="space-y-4">
            {selectedPyqExam ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <button
                    onClick={() => {
                      setSelectedPyqExam(null);
                      setPyqPapers([]);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-white"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back to Exams
                  </button>
                  <span className="text-xs text-zinc-400">{pyqTotal} papers</span>
                </div>
                <h2 className="text-base font-bold text-white">{selectedPyqExam.name}</h2>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={pyqQuery}
                    onChange={(e) => setPyqQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') void fetchPyqPapers(selectedPyqExam.id, 0, false, pyqQuery);
                    }}
                    placeholder="Filter by year, shift, date..."
                    className="flex-1 bg-[#0d0f15] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-500"
                  />
                  <button
                    onClick={() => void fetchPyqPapers(selectedPyqExam.id, 0, false, pyqQuery)}
                    className="px-4 py-2.5 rounded-xl bg-white text-[#06070a] text-xs font-bold"
                  >
                    Search
                  </button>
                </div>
                {loadingPyq && pyqPapers.length === 0 ? (
                  <div className="space-y-3">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-20 rounded-2xl bg-[#0d0f15] skel" />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pyqPapers.map((p) => renderTestRow(p))}
                    {pyqHasMore && (
                      <div className="text-center pt-2">
                        <button
                          onClick={() => void fetchPyqPapers(selectedPyqExam.id, pyqPapers.length, true)}
                          className="px-6 py-2.5 rounded-xl bg-[#151822] border border-white/10 text-zinc-200 text-xs font-semibold"
                        >
                          Load More Papers
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 overflow-x-auto hide-scroll">
                  {pyqBoards.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => setSelectedPyqBoardId(b.id)}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                        selectedPyqBoardId === b.id
                          ? 'bg-blue-500 text-white'
                          : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                      }`}
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
                {loadingPyq ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <div key={n} className="h-24 rounded-2xl bg-[#0d0f15] skel" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {(activePyqBoard?.exams || []).map((ex) => (
                      <button
                        key={ex.id}
                        onClick={() => {
                          setSelectedPyqExam({ id: ex.id, name: ex.name });
                          setPyqQuery('');
                          void fetchPyqPapers(ex.id, 0, false, '');
                        }}
                        className="text-left bg-[#0d0f15] hover:bg-[#131620] border border-white/[0.07] rounded-2xl p-4 flex items-center justify-between gap-3 transition-colors"
                      >
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-white truncate">{ex.name}</h3>
                          <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                            {ex.paperCount || 0} Papers
                            {ex.firstYear && ex.lastYear ? ` • ${ex.firstYear}-${ex.lastYear}` : ''}
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 5: CHAPTER TESTS */}
        {activeTab === 'chapter' && (
          <div className="space-y-4">
            <div className="flex items-center gap-2 overflow-x-auto hide-scroll">
              {chBoards.map((b) => (
                <button
                  key={b.id}
                  onClick={() => {
                    setChBoardId(b.id);
                    setChSubjectId('');
                    void fetchChapterMetaAndList(b.id, '', 0, false, chQuery);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                    chBoardId === b.id ? 'bg-blue-500 text-white' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                  }`}
                >
                  {b.name}
                </button>
              ))}
            </div>

            {chSubjects.length > 0 && (
              <div className="flex items-center gap-2 overflow-x-auto hide-scroll">
                <button
                  onClick={() => {
                    setChSubjectId('');
                    void fetchChapterMetaAndList(chBoardId, '', 0, false, chQuery);
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                    chSubjectId === '' ? 'bg-white text-[#06070a]' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                  }`}
                >
                  All Subjects
                </button>
                {chSubjects.map((s) => (
                  <button
                    key={s.id}
                    onClick={() => {
                      setChSubjectId(s.id);
                      void fetchChapterMetaAndList(chBoardId, s.id, 0, false, chQuery);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                      chSubjectId === s.id ? 'bg-white text-[#06070a]' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                    }`}
                  >
                    {s.name}
                  </button>
                ))}
              </div>
            )}

            <div className="flex gap-2">
              <input
                type="text"
                value={chQuery}
                onChange={(e) => setChQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void fetchChapterMetaAndList(chBoardId, chSubjectId, 0, false, chQuery);
                }}
                placeholder="Search chapter tests..."
                className="flex-1 bg-[#0d0f15] border border-white/[0.08] rounded-xl px-4 py-2.5 text-xs sm:text-sm text-white placeholder:text-zinc-500"
              />
              <button
                onClick={() => void fetchChapterMetaAndList(chBoardId, chSubjectId, 0, false, chQuery)}
                className="px-4 py-2.5 rounded-xl bg-white text-[#06070a] text-xs font-bold"
              >
                Search
              </button>
            </div>

            {loadingCh && chTests.length === 0 ? (
              <div className="space-y-3">
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="h-20 rounded-2xl bg-[#0d0f15] skel" />
                ))}
              </div>
            ) : (
              <div className="space-y-3">
                {chTests.map((t) => renderTestRow(t))}
                {chHasMore && (
                  <div className="text-center pt-2">
                    <button
                      onClick={() => void fetchChapterMetaAndList(chBoardId, chSubjectId, chTests.length, true)}
                      className="px-6 py-2.5 rounded-xl bg-[#151822] border border-white/10 text-zinc-200 text-xs font-semibold"
                    >
                      Load More ({chTests.length}/{chTotal})
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* TAB 6: SECTIONAL TESTS */}
        {activeTab === 'sectional' && (
          <div className="space-y-4">
            {selectedSection ? (
              <>
                <div className="flex items-center justify-between gap-3">
                  <button
                    onClick={() => {
                      setSelectedSection(null);
                      setSecTests([]);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-300 hover:text-white"
                  >
                    <ArrowLeft className="w-4 h-4" /> Back to Sections
                  </button>
                  <span className="text-xs text-zinc-400">{secTotal} tests</span>
                </div>
                <h2 className="text-base font-bold text-white">{selectedSection.name} Sectional Tests</h2>
                {loadingSec && secTests.length === 0 ? (
                  <div className="space-y-3">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-20 rounded-2xl bg-[#0d0f15] skel" />
                    ))}
                  </div>
                ) : (
                  <div className="space-y-3">
                    {secTests.map((t) => renderTestRow(t))}
                    {secHasMore && (
                      <div className="text-center pt-2">
                        <button
                          onClick={() => void fetchSectionalRows(secBoardId, selectedSection.id, secTests.length, true)}
                          className="px-6 py-2.5 rounded-xl bg-[#151822] border border-white/10 text-zinc-200 text-xs font-semibold"
                        >
                          Load More ({secTests.length}/{secTotal})
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="flex items-center gap-2 overflow-x-auto hide-scroll">
                  {secBoards.map((b) => (
                    <button
                      key={b.id}
                      onClick={() => {
                        setSecBoardId(b.id);
                        void fetchSectionalMeta(b.id);
                      }}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                        secBoardId === b.id ? 'bg-blue-500 text-white' : 'bg-[#0d0f15] text-zinc-400 border border-white/[0.07]'
                      }`}
                    >
                      {b.name}
                    </button>
                  ))}
                </div>
                {loadingSec ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {[1, 2, 3, 4].map((n) => (
                      <div key={n} className="h-24 rounded-2xl bg-[#0d0f15] skel" />
                    ))}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {secSections.map((sec) => (
                      <button
                        key={sec.id}
                        onClick={() => {
                          setSelectedSection(sec);
                          void fetchSectionalRows(secBoardId, sec.id, 0, false);
                        }}
                        className="text-left bg-[#0d0f15] hover:bg-[#131620] border border-white/[0.07] rounded-2xl p-4 flex items-center justify-between gap-3 transition-colors"
                      >
                        <div>
                          <h3 className="text-sm font-semibold text-white">{sec.name}</h3>
                          <p className="text-xs text-zinc-400 mt-1 tabular-nums">
                            {sec.testCount || 0} Tests • {sec.questions || 0} Qs • {sec.minutes || 0}m
                          </p>
                        </div>
                        <ChevronRight className="w-4 h-4 text-zinc-500 shrink-0" />
                      </button>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* TAB 7: ATTEMPTED TESTS */}
        {activeTab === 'attempted' && (
          <div className="space-y-4">
            {loadingAttempted && localAttempts.length === 0 ? (
              <div className="space-y-3">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="h-20 rounded-2xl bg-[#0d0f15] skel" />
                ))}
              </div>
            ) : (
              <>
                {localAttempts.length > 0 && (
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-emerald-400">
                      Recent Attempts ({localAttempts.length})
                    </h2>
                    {localAttempts.map((a) =>
                      renderTestRow({
                        id: a.seriesId,
                        seriesId: a.seriesId,
                        title: a.title,
                        questions: a.totalQuestions,
                        marks: a.totalMarks,
                        durationMins: 0,
                        testType: a.testType,
                        isAttempted: true,
                        bestScore: a.score
                      })
                    )}
                  </div>
                )}

                {attemptedServer.length > 0 && (
                  <div className="space-y-3">
                    <h2 className="text-sm font-semibold text-blue-400">
                      Vidyagram Attempt History ({attemptedServer.length})
                    </h2>
                    {attemptedServer.map((t) => renderTestRow(t))}
                  </div>
                )}

                {localAttempts.length === 0 && attemptedServer.length === 0 && (
                  <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-12 text-center">
                    <History className="w-8 h-8 text-zinc-500 mx-auto mb-2" />
                    <p className="text-sm font-semibold text-white">No Attempted Tests Yet</p>
                    <p className="text-xs text-zinc-400 mt-1 mb-4">
                      Start any test from Test Series, Live Tests, PYQs, or Chapter Tests to track your scores here.
                    </p>
                    <button
                      onClick={() => setActiveTab('series')}
                      className="px-4 py-2 rounded-xl bg-white text-[#06070a] text-xs font-bold"
                    >
                      Browse Test Series
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
