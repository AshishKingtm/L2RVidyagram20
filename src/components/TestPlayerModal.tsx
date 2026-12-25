import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  X,
  Clock,
  ChevronLeft,
  ChevronRight,
  Flag,
  CheckCircle2,
  XCircle,
  MinusCircle,
  AlertCircle,
  RefreshCw,
  Award,
  BookOpen,
  Languages,
  LayoutGrid,
  RotateCcw,
  Check
} from 'lucide-react';
import type {
  CourseTestItem,
  TestSection,
  TestQuestion,
  TestSubmitResult,
  LocalTestAttemptRecord
} from '../types.ts';
import { formatTimer, sanitizeHtml } from '../utils/helpers.ts';
import { apiClient, getApiErrorMessage } from '../utils/apiClient.ts';

interface TestPlayerModalProps {
  test: CourseTestItem;
  initialMode?: 'instructions' | 'solution';
  sessionId?: string;
  userId?: string;
  onClose: () => void;
  onAttemptSaved?: (record: LocalTestAttemptRecord) => void;
}

const OPTION_LABELS = ['A', 'B', 'C', 'D', 'E', 'F'];
export const TEST_ATTEMPTS_STORAGE_KEY = 'l2rstudy_test_attempts';

function saveLocalAttempt(record: LocalTestAttemptRecord) {
  try {
    const raw = localStorage.getItem(TEST_ATTEMPTS_STORAGE_KEY);
    const list: LocalTestAttemptRecord[] = raw ? JSON.parse(raw) : [];
    const filtered = list.filter((r) => r.seriesId !== record.seriesId);
    const next = [record, ...filtered].slice(0, 100);
    localStorage.setItem(TEST_ATTEMPTS_STORAGE_KEY, JSON.stringify(next));
  } catch {}
}

export function loadLocalAttempts(): LocalTestAttemptRecord[] {
  try {
    const raw = localStorage.getItem(TEST_ATTEMPTS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function getLocalAttempt(seriesId: string): LocalTestAttemptRecord | undefined {
  return loadLocalAttempts().find((a) => a.seriesId === seriesId);
}

type ModalMode = 'instructions' | 'exam' | 'result' | 'solution';
type SolutionFilter = 'all' | 'correct' | 'incorrect' | 'skipped';

const SafeHtml: React.FC<{ html: string; className?: string }> = ({ html, className }) => {
  const clean = useMemo(() => sanitizeHtml(html), [html]);
  return (
    <div
      className={`test-rich-html ${className || ''}`}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
};

export const TestPlayerModal: React.FC<TestPlayerModalProps> = ({
  test,
  initialMode = 'instructions',
  sessionId,
  onClose,
  onAttemptSaved
}) => {
  const seriesId = test.seriesId || test.id;

  const [mode, setMode] = useState<ModalMode>(initialMode);
  const [lang, setLang] = useState<'en' | 'hi'>(
    test.languages?.includes('en') ? 'en' : test.languages?.includes('hi') ? 'hi' : 'en'
  );

  // Instructions / metadata
  const [instructionsMap, setInstructionsMap] = useState<{ en: string; hi: string }>({ en: '', hi: '' });
  const [loadingMeta, setLoadingMeta] = useState<boolean>(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const instructionsHtml =
    lang === 'hi'
      ? instructionsMap.hi || instructionsMap.en
      : instructionsMap.en || instructionsMap.hi;

  // Exam data
  const [sections, setSections] = useState<TestSection[]>([]);
  const [loadingQuestions, setLoadingQuestions] = useState<boolean>(false);
  const [examError, setExamError] = useState<string | null>(null);
  const [activeSecIdx, setActiveSecIdx] = useState<number>(0);
  const [activeQIdx, setActiveQIdx] = useState<number>(0);
  const [durationMins, setDurationMins] = useState<number>(test.durationMins || 60);
  const [remainingSecs, setRemainingSecs] = useState<number>((test.durationMins || 60) * 60);
  const [elapsedSecs, setElapsedSecs] = useState<number>(0);

  // User responses
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [marked, setMarked] = useState<Record<string, boolean>>({});
  const [visited, setVisited] = useState<Record<string, boolean>>({});
  const [questionTimes, setQuestionTimes] = useState<Record<string, number>>({});
  const [paletteOpen, setPaletteOpen] = useState<boolean>(false);
  const [confirmSubmitOpen, setConfirmSubmitOpen] = useState<boolean>(false);
  const [submitting, setSubmitting] = useState<boolean>(false);

  // Results & Solutions
  const [submitResult, setSubmitResult] = useState<TestSubmitResult | null>(null);
  const [solutionSections, setSolutionSections] = useState<TestSection[]>([]);
  const [loadingSolutions, setLoadingSolutions] = useState<boolean>(false);
  const [solutionError, setSolutionError] = useState<string | null>(null);
  const [solutionFilter, setSolutionFilter] = useState<SolutionFilter>('all');
  const [solutionSecIdx, setSolutionSecIdx] = useState<number>(0);

  const activeQuestionStartRef = useRef<number>(Date.now());
  const answersRef = useRef(answers);
  const markedRef = useRef(marked);
  const visitedRef = useRef(visited);
  const questionTimesRef = useRef(questionTimes);
  const elapsedSecsRef = useRef(elapsedSecs);
  const submittedRef = useRef(false);

  answersRef.current = answers;
  markedRef.current = marked;
  visitedRef.current = visited;
  questionTimesRef.current = questionTimes;
  elapsedSecsRef.current = elapsedSecs;

  const headers = useMemo(() => {
    const h: Record<string, string> = {};
    if (sessionId) h['X-Session-Id'] = sessionId;
    return h;
  }, [sessionId]);

  const currentSection = sections[activeSecIdx];
  const currentQuestion: TestQuestion | undefined = currentSection?.questions?.[activeQIdx];

  const isBilingual = useMemo(() => {
    return (
      Boolean(test.isBilingual) ||
      Boolean(test.languages?.includes('hi') && test.languages?.includes('en')) ||
      sections.some((s) => s.isBilingual) ||
      solutionSections.some((s) => s.isBilingual)
    );
  }, [test.isBilingual, test.languages, sections, solutionSections]);

  // Track time spent on the current question
  const flushCurrentQuestionTime = useCallback(() => {
    const qid = sections[activeSecIdx]?.questions?.[activeQIdx]?.qid;
    if (!qid) return;
    const spent = Math.max(0, Math.round((Date.now() - activeQuestionStartRef.current) / 1000));
    activeQuestionStartRef.current = Date.now();
    if (spent > 0) {
      setQuestionTimes((prev) => ({ ...prev, [qid]: (prev[qid] || 0) + spent }));
    }
  }, [sections, activeSecIdx, activeQIdx]);

  // Mark current question as visited
  useEffect(() => {
    if (mode === 'exam' && currentQuestion?.qid) {
      setVisited((prev) => (prev[currentQuestion.qid] ? prev : { ...prev, [currentQuestion.qid]: true }));
      activeQuestionStartRef.current = Date.now();
    }
  }, [mode, currentQuestion?.qid]);

  // Load instructions on mount if starting in instructions mode
  useEffect(() => {
    if (initialMode !== 'instructions') return;
    let cancelled = false;
    setLoadingMeta(true);
    setMetaError(null);
    apiClient
      .get<{ instructions?: { generalInstructionEnglish?: string; generalInstructionHindi?: string } }>(
        `/api/tests/${encodeURIComponent(seriesId)}/instructions`,
        { headers }
      )
      .then((res) => {
        if (cancelled) return;
        const ins = res.data?.instructions;
        setInstructionsMap({
          en: String(ins?.generalInstructionEnglish || ''),
          hi: String(ins?.generalInstructionHindi || '')
        });
      })
      .catch((e) => {
        if (!cancelled) setMetaError(getApiErrorMessage(e, 'Could not load instructions.'));
      })
      .finally(() => {
        if (!cancelled) setLoadingMeta(false);
      });
    return () => {
      cancelled = true;
    };
  }, [seriesId, initialMode, headers]);

  const loadSolutions = useCallback(async () => {
    setLoadingSolutions(true);
    setSolutionError(null);
    try {
      const res = await apiClient.get<{ sections?: TestSection[]; error?: string }>(
        `/api/tests/${encodeURIComponent(seriesId)}/solutions`,
        { headers }
      );
      const json = res.data;
      if (!Array.isArray(json?.sections) || json.sections.length === 0) {
        setSolutionError(json?.error || 'Detailed solutions are not available for this test yet.');
        return;
      }
      setSolutionSections(json.sections);
      setSolutionSecIdx(0);
      const local = getLocalAttempt(seriesId);
      if (local && Object.keys(answersRef.current).length === 0) {
        setAnswers(local.answers || {});
      }
    } catch (e: unknown) {
      setSolutionError(getApiErrorMessage(e, 'Failed to load solutions.'));
    } finally {
      setLoadingSolutions(false);
    }
  }, [seriesId, headers]);

  useEffect(() => {
    if (initialMode === 'solution') {
      void loadSolutions();
    }
  }, [initialMode, loadSolutions]);

  const handleSubmitTest = useCallback(async () => {
    if (submittedRef.current) return;
    submittedRef.current = true;
    setConfirmSubmitOpen(false);
    setSubmitting(true);
    flushCurrentQuestionTime();

    try {
      const res = await apiClient.post<TestSubmitResult & { error?: string }>(
        `/api/tests/${encodeURIComponent(seriesId)}/submit`,
        {
          answers: answersRef.current,
          marked: markedRef.current,
          visited: visitedRef.current,
          questionTimes: questionTimesRef.current,
          timeSpentSecs: elapsedSecsRef.current,
          totalTimeMins: durationMins,
          testType: test.testType || 'test-series',
          packageId: test.packageId,
          courseId: test.courseId
        },
        { headers }
      );
      const json = res.data;
      if (!json?.success) {
        submittedRef.current = false;
        setExamError(json?.error || 'Failed to submit test. Please try again.');
        setSubmitting(false);
        return;
      }
      setSubmitResult(json);
      if (Array.isArray(json.solutions) && json.solutions.length > 0) {
        setSolutionSections(json.solutions);
      }
      const attemptRecord: LocalTestAttemptRecord = {
        seriesId,
        title: test.title,
        testType: test.testType || 'test-series',
        score: json.summary.score,
        totalMarks: json.summary.totalMarks,
        correct: json.summary.correct,
        incorrect: json.summary.incorrect,
        unattempted: json.summary.unattempted,
        totalQuestions: json.summary.totalQuestions,
        accuracy: json.summary.accuracy,
        timeSpentSecs: json.summary.timeSpentSecs,
        submittedAt: new Date().toISOString(),
        answers: { ...answersRef.current }
      };
      saveLocalAttempt(attemptRecord);
      onAttemptSaved?.(attemptRecord);
      setMode('result');
    } catch (e: unknown) {
      submittedRef.current = false;
      setExamError((e as Error).message || 'Network error while submitting test.');
    } finally {
      setSubmitting(false);
    }
  }, [seriesId, headers, durationMins, test, flushCurrentQuestionTime, onAttemptSaved]);

  // Countdown timer in exam mode
  useEffect(() => {
    if (mode !== 'exam' || sections.length === 0 || submitting) return;
    const timer = setInterval(() => {
      setElapsedSecs((prev) => prev + 1);
      setRemainingSecs((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          void handleSubmitTest();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [mode, sections.length, submitting, handleSubmitTest]);

  const handleStartTest = async () => {
    setLoadingQuestions(true);
    setExamError(null);
    submittedRef.current = false;
    try {
      const res = await apiClient.get<{ sections?: TestSection[]; durationMins?: number; error?: string }>(
        `/api/tests/${encodeURIComponent(seriesId)}/questions`,
        { headers }
      );
      const json = res.data;
      if (!Array.isArray(json?.sections) || json.sections.length === 0) {
        setExamError(json?.error || 'Questions are not available for this test right now.');
        return;
      }
      const secs = json.sections as TestSection[];
      const dur = Number(json.durationMins || test.durationMins || 60) || 60;
      setSections(secs);
      setDurationMins(dur);
      setRemainingSecs(dur * 60);
      setElapsedSecs(0);
      setAnswers({});
      setMarked({});
      setVisited({});
      setQuestionTimes({});
      setSubmitResult(null);
      setActiveSecIdx(0);
      setActiveQIdx(0);
      setMode('exam');
    } catch (e: unknown) {
      setExamError((e as Error).message || 'Failed to load test questions.');
    } finally {
      setLoadingQuestions(false);
    }
  };

  const navigateQuestion = (secIdx: number, qIdx: number) => {
    flushCurrentQuestionTime();
    setActiveSecIdx(secIdx);
    setActiveQIdx(qIdx);
    setPaletteOpen(false);
  };

  const handleNextQuestion = () => {
    if (!currentSection) return;
    if (activeQIdx < currentSection.questions.length - 1) {
      navigateQuestion(activeSecIdx, activeQIdx + 1);
    } else if (activeSecIdx < sections.length - 1) {
      navigateQuestion(activeSecIdx + 1, 0);
    }
  };

  const handlePrevQuestion = () => {
    if (activeQIdx > 0) {
      navigateQuestion(activeSecIdx, activeQIdx - 1);
    } else if (activeSecIdx > 0) {
      const prevLen = sections[activeSecIdx - 1].questions.length;
      navigateQuestion(activeSecIdx - 1, Math.max(0, prevLen - 1));
    }
  };

  const handleSelectOption = (optionNum: string) => {
    if (!currentQuestion) return;
    setAnswers((prev) => ({ ...prev, [currentQuestion.qid]: optionNum }));
  };

  const handleClearResponse = () => {
    if (!currentQuestion) return;
    setAnswers((prev) => {
      const next = { ...prev };
      delete next[currentQuestion.qid];
      return next;
    });
  };

  const handleMarkAndNext = () => {
    if (!currentQuestion) return;
    setMarked((prev) => ({ ...prev, [currentQuestion.qid]: true }));
    handleNextQuestion();
  };

  const handleSaveAndNext = () => {
    if (!currentQuestion) return;
    setMarked((prev) => {
      if (!prev[currentQuestion.qid]) return prev;
      const next = { ...prev };
      delete next[currentQuestion.qid];
      return next;
    });
    handleNextQuestion();
  };

  // Summary counts for palette
  const paletteCounts = useMemo(() => {
    let total = 0;
    let answered = 0;
    let markedOnly = 0;
    let answeredMarked = 0;
    let notAnswered = 0;
    let notVisited = 0;
    for (const sec of sections) {
      for (const q of sec.questions) {
        total++;
        const hasAns = Boolean(answers[q.qid]);
        const isMk = Boolean(marked[q.qid]);
        const isVis = Boolean(visited[q.qid]);
        if (hasAns && isMk) answeredMarked++;
        else if (hasAns) answered++;
        else if (isMk) markedOnly++;
        else if (isVis) notAnswered++;
        else notVisited++;
      }
    }
    return { total, answered, markedOnly, answeredMarked, notAnswered, notVisited };
  }, [sections, answers, marked, visited]);

  const getQuestionBadgeStyle = (qid: string, isActive: boolean) => {
    const hasAns = Boolean(answers[qid]);
    const isMk = Boolean(marked[qid]);
    const isVis = Boolean(visited[qid]);
    let base = 'bg-zinc-900 border-white/10 text-zinc-400';
    if (hasAns && isMk) base = 'bg-indigo-600 border-indigo-400 text-white';
    else if (hasAns) base = 'bg-emerald-600 border-emerald-400 text-white';
    else if (isMk) base = 'bg-amber-600 border-amber-400 text-white';
    else if (isVis) base = 'bg-rose-600/90 border-rose-400 text-white';
    return `${base} ${isActive ? 'ring-2 ring-white ring-offset-2 ring-offset-[#0a0c12]' : ''}`;
  };

  const renderPaletteContent = () => (
    <div className="flex flex-col h-full">
      <div className="p-4 border-b border-white/[0.07]">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-semibold text-white">Question Palette</h3>
          <button
            onClick={() => setPaletteOpen(false)}
            className="lg:hidden w-8 h-8 rounded-lg bg-white/5 flex items-center justify-center text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="grid grid-cols-2 gap-2 text-[11px] text-zinc-300">
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-emerald-600 shrink-0" />
            <span>Answered ({paletteCounts.answered})</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-rose-600 shrink-0" />
            <span>Not Ans. ({paletteCounts.notAnswered})</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-amber-600 shrink-0" />
            <span>Marked ({paletteCounts.markedOnly})</span>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="w-3 h-3 rounded bg-indigo-600 shrink-0" />
            <span>Ans + Mark ({paletteCounts.answeredMarked})</span>
          </div>
          <div className="flex items-center gap-1.5 col-span-2">
            <span className="w-3 h-3 rounded bg-zinc-800 border border-white/15 shrink-0" />
            <span>Not Visited ({paletteCounts.notVisited})</span>
          </div>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-3">
          {currentSection?.sectionName}
        </div>
        <div className="grid grid-cols-5 gap-2">
          {currentSection?.questions.map((q, idx) => (
            <button
              key={q.qid}
              onClick={() => navigateQuestion(activeSecIdx, idx)}
              className={`h-9 rounded-lg border text-xs font-bold transition-transform active:scale-95 ${getQuestionBadgeStyle(
                q.qid,
                idx === activeQIdx
              )}`}
            >
              {idx + 1}
            </button>
          ))}
        </div>
      </div>

      <div className="p-4 border-t border-white/[0.07]">
        <button
          onClick={() => {
            setPaletteOpen(false);
            setConfirmSubmitOpen(true);
          }}
          disabled={submitting}
          className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05100a] text-sm font-bold transition-colors disabled:opacity-60"
        >
          {submitting ? 'Submitting...' : 'Submit Test'}
        </button>
      </div>
    </div>
  );

  // Filtered solution items
  const activeSolSection = solutionSections[solutionSecIdx];
  const filteredSolutions = useMemo(() => {
    const list = activeSolSection?.questions || [];
    return list.map((q, idx) => ({ q, idx })).filter(({ q }) => {
      const userAns = String(answers[q.qid] || '').trim();
      const correctAns = String(q.answerEn || q.answerHi || '').trim();
      if (solutionFilter === 'all') return true;
      if (solutionFilter === 'skipped') return !userAns;
      if (solutionFilter === 'correct') return Boolean(userAns && correctAns && userAns === correctAns);
      if (solutionFilter === 'incorrect') return Boolean(userAns && correctAns && userAns !== correctAns);
      return true;
    });
  }, [activeSolSection, answers, solutionFilter]);

  return (
    <div className="fixed inset-0 z-50 bg-[#06070a] text-zinc-100 flex flex-col overflow-hidden">
      {/* Top Bar */}
      <header className="shrink-0 h-14 px-3 sm:px-5 bg-[#0a0c12] border-b border-white/[0.08] flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            onClick={onClose}
            className="w-9 h-9 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] flex items-center justify-center text-zinc-300 hover:text-white shrink-0"
            aria-label="Close test"
          >
            <X className="w-4 h-4" />
          </button>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-white truncate">{test.title}</h2>
            <p className="text-[11px] text-zinc-400 truncate">
              {mode === 'instructions' && 'Test Instructions'}
              {mode === 'exam' && `${paletteCounts.answered}/${paletteCounts.total} Answered`}
              {mode === 'result' && 'Test Result & Analysis'}
              {mode === 'solution' && 'Detailed Solutions'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {mode === 'exam' && (
            <div
              className={`px-2.5 sm:px-3 py-1.5 rounded-xl border text-xs sm:text-sm font-mono font-bold inline-flex items-center gap-1.5 ${
                remainingSecs < 300
                  ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                  : 'bg-blue-500/10 border-blue-500/25 text-blue-300'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{formatTimer(remainingSecs)}</span>
            </div>
          )}

          {isBilingual && (
            <button
              onClick={() => setLang((prev) => (prev === 'en' ? 'hi' : 'en'))}
              className="px-2.5 py-1.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] border border-white/10 text-xs font-semibold text-zinc-200 inline-flex items-center gap-1.5"
              title="Switch Language"
            >
              <Languages className="w-3.5 h-3.5 text-amber-400" />
              <span>{lang === 'en' ? 'EN' : 'HI'}</span>
            </button>
          )}

          {mode === 'exam' && (
            <button
              onClick={() => setPaletteOpen(true)}
              className="lg:hidden w-9 h-9 rounded-xl bg-white/[0.06] border border-white/10 flex items-center justify-center text-zinc-200"
              aria-label="Open question palette"
            >
              <LayoutGrid className="w-4 h-4" />
            </button>
          )}
        </div>
      </header>

      {/* BODY */}
      {mode === 'instructions' && (
        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="max-w-3xl mx-auto space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Questions</p>
                <p className="text-xl font-bold text-white mt-1">{test.questions || '—'}</p>
              </div>
              <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Total Marks</p>
                <p className="text-xl font-bold text-white mt-1">{test.marks || '—'}</p>
              </div>
              <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Duration</p>
                <p className="text-xl font-bold text-white mt-1">{test.durationMins || 60} min</p>
              </div>
              <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-4">
                <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Marking</p>
                <p className="text-sm font-bold text-amber-300 mt-1.5">
                  {test.negativeMarks && test.negativeMarks > 0
                    ? test.negativeMarks > 1
                      ? `-${Number(test.negativeMarks).toFixed(0)}% neg`
                      : `-${test.negativeMarks} neg`
                    : 'No negative'}
                </p>
              </div>
            </div>

            <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-5">
              <h3 className="text-sm font-semibold text-white mb-3 flex items-center gap-2">
                <BookOpen className="w-4 h-4 text-blue-400" />
                General Instructions
              </h3>
              {loadingMeta ? (
                <div className="space-y-2.5">
                  <div className="h-4 rounded bg-white/5 skel w-5/6" />
                  <div className="h-4 rounded bg-white/5 skel w-4/6" />
                  <div className="h-4 rounded bg-white/5 skel w-full" />
                </div>
              ) : instructionsHtml ? (
                <SafeHtml
                  html={instructionsHtml}
                  className="text-xs sm:text-sm text-zinc-300 leading-relaxed space-y-2 [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
                />
              ) : (
                <ul className="text-xs sm:text-sm text-zinc-300 space-y-2 list-disc pl-5">
                  <li>The countdown timer starts immediately when you click Start Test.</li>
                  <li>You can switch between sections and jump to any question using the question palette.</li>
                  <li>Use Mark for Review to revisit tricky questions before submitting.</li>
                  <li>The test automatically submits when the timer reaches zero.</li>
                  {metaError && <li className="text-amber-400">{metaError}</li>}
                </ul>
              )}
            </div>

            {examError && (
              <div className="bg-rose-500/10 border border-rose-500/25 rounded-2xl p-4 text-xs sm:text-sm text-rose-300 flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{examError}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <button
                onClick={async () => {
                  setMode('solution');
                  await loadSolutions();
                }}
                className="px-4 py-3 rounded-xl bg-[#151822] hover:bg-[#1c202d] border border-white/10 text-zinc-200 text-xs sm:text-sm font-semibold inline-flex items-center gap-2"
              >
                <BookOpen className="w-4 h-4 text-blue-400" />
                <span>View Solutions</span>
              </button>

              <button
                onClick={handleStartTest}
                disabled={loadingQuestions}
                className="flex-1 sm:flex-none sm:min-w-[220px] py-3 px-6 rounded-xl bg-white hover:bg-zinc-100 text-[#06070a] text-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-60"
              >
                {loadingQuestions ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Loading Questions...</span>
                  </>
                ) : (
                  <>
                    <Award className="w-4 h-4" />
                    <span>Start Test Now</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {mode === 'exam' && (
        <div className="flex-1 flex min-h-0 overflow-hidden">
          <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
            {/* Section Tabs */}
            {sections.length > 1 && (
              <div className="shrink-0 bg-[#090b10] border-b border-white/[0.06] px-3 py-2 flex items-center gap-2 overflow-x-auto hide-scroll">
                {sections.map((sec, idx) => (
                  <button
                    key={sec.sectionId}
                    onClick={() => navigateQuestion(idx, 0)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      idx === activeSecIdx
                        ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                        : 'bg-white/[0.04] text-zinc-400 border border-white/[0.06] hover:text-white'
                    }`}
                  >
                    {sec.sectionName} ({sec.questions.length})
                  </button>
                ))}
              </div>
            )}

            {/* Question Body */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6">
              {currentQuestion ? (
                <div className="max-w-3xl mx-auto space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/[0.06]">
                    <div className="flex items-center gap-2">
                      <span className="text-sm sm:text-base font-bold text-white">
                        Question {activeQIdx + 1}
                      </span>
                      <span className="text-xs text-zinc-500">
                        of {currentSection.questions.length}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/25">
                        +{currentQuestion.marks}
                      </span>
                      {currentQuestion.negativeMarks > 0 && (
                        <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/25">
                          -{currentQuestion.negativeMarks}
                        </span>
                      )}
                    </div>
                  </div>

                  {((lang === 'hi' ? currentQuestion.passageHi : currentQuestion.passageEn) ||
                    currentQuestion.passageEn) && (
                    <div className="bg-[#0d0f15] border border-white/[0.08] rounded-2xl p-4 text-xs sm:text-sm text-zinc-300 leading-relaxed max-h-56 overflow-y-auto">
                      <SafeHtml
                        html={
                          (lang === 'hi' ? currentQuestion.passageHi : currentQuestion.passageEn) ||
                          currentQuestion.passageEn ||
                          ''
                        }
                      />
                    </div>
                  )}

                  <div className="text-sm sm:text-[15px] text-white leading-relaxed font-medium [&_img]:max-w-full [&_img]:rounded-lg [&_img]:my-2 [&_img]:bg-white [&_img]:p-1 [&_table]:border-collapse [&_td]:border [&_td]:border-white/20 [&_td]:p-2 [&_th]:border [&_th]:border-white/20 [&_th]:p-2">
                    <SafeHtml
                      html={
                        (lang === 'hi' ? currentQuestion.questionHi : currentQuestion.questionEn) ||
                        currentQuestion.questionEn
                      }
                    />
                  </div>

                  <div className="space-y-2.5 pt-1">
                    {(lang === 'hi' ? currentQuestion.optionsHi : currentQuestion.optionsEn).map(
                      (optHtml, oIdx) => {
                        const optVal = String(oIdx + 1);
                        const isSelected = answers[currentQuestion.qid] === optVal;
                        return (
                          <button
                            key={optVal}
                            type="button"
                            onClick={() => handleSelectOption(optVal)}
                            className={`w-full text-left p-3.5 sm:p-4 rounded-2xl border transition-all flex items-start gap-3 ${
                              isSelected
                                ? 'bg-blue-500/15 border-blue-400/70 text-white'
                                : 'bg-[#0d0f15] border-white/[0.08] text-zinc-200 hover:border-white/20 hover:bg-[#131620]'
                            }`}
                          >
                            <span
                              className={`w-7 h-7 rounded-lg text-xs font-bold flex items-center justify-center shrink-0 border ${
                                isSelected
                                  ? 'bg-blue-500 border-blue-300 text-white'
                                  : 'bg-white/[0.05] border-white/10 text-zinc-300'
                              }`}
                            >
                              {OPTION_LABELS[oIdx] || optVal}
                            </span>
                            <div className="flex-1 min-w-0 text-sm leading-relaxed pt-0.5 [&_img]:max-w-full [&_img]:bg-white [&_img]:p-1 [&_img]:rounded">
                              <SafeHtml html={optHtml} />
                            </div>
                          </button>
                        );
                      }
                    )}
                  </div>

                  {examError && (
                    <div className="bg-rose-500/10 border border-rose-500/25 rounded-xl p-3 text-xs text-rose-300">
                      {examError}
                    </div>
                  )}
                </div>
              ) : (
                <div className="h-full flex items-center justify-center text-zinc-400 text-sm">
                  No questions found in this section.
                </div>
              )}
            </div>

            {/* Bottom Controls */}
            <footer className="shrink-0 bg-[#0a0c12] border-t border-white/[0.08] px-3 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <button
                  onClick={handleMarkAndNext}
                  className="px-3 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 text-amber-300 border border-amber-500/25 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Flag className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Mark & Next</span>
                  <span className="sm:hidden">Mark</span>
                </button>
                <button
                  onClick={handleClearResponse}
                  disabled={!currentQuestion || !answers[currentQuestion.qid]}
                  className="px-3 py-2 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-zinc-300 border border-white/10 text-xs font-semibold disabled:opacity-40"
                >
                  Clear
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={handlePrevQuestion}
                  disabled={activeSecIdx === 0 && activeQIdx === 0}
                  className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-zinc-200 border border-white/10 text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">Prev</span>
                </button>
                <button
                  onClick={handleSaveAndNext}
                  className="px-4 py-2 rounded-xl bg-white hover:bg-zinc-100 text-[#06070a] text-xs font-bold inline-flex items-center gap-1"
                >
                  <span>Save & Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setConfirmSubmitOpen(true)}
                  disabled={submitting}
                  className="lg:hidden px-3.5 py-2 rounded-xl bg-emerald-500 text-[#05100a] text-xs font-bold"
                >
                  Submit
                </button>
              </div>
            </footer>
          </div>

          {/* Desktop Question Palette */}
          <aside className="hidden lg:flex w-72 shrink-0 bg-[#0a0c12] border-l border-white/[0.08] flex-col">
            {renderPaletteContent()}
          </aside>

          {/* Mobile Drawer Palette */}
          {paletteOpen && (
            <div className="fixed inset-0 z-50 lg:hidden flex justify-end bg-black/70">
              <div className="w-72 max-w-[85vw] bg-[#0a0c12] h-full border-l border-white/10 flex flex-col">
                {renderPaletteContent()}
              </div>
            </div>
          )}

          {/* Submit Confirmation Dialog */}
          {confirmSubmitOpen && (
            <div className="fixed inset-0 z-[60] bg-black/75 flex items-center justify-center p-4">
              <div className="w-full max-w-sm bg-[#0d0f15] border border-white/10 rounded-2xl p-5 space-y-4">
                <h3 className="text-base font-bold text-white">Submit Test?</h3>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-2.5">
                    <div className="text-lg font-bold text-emerald-400">
                      {paletteCounts.answered + paletteCounts.answeredMarked}
                    </div>
                    <div className="text-zinc-400">Answered</div>
                  </div>
                  <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-2.5">
                    <div className="text-lg font-bold text-amber-400">
                      {paletteCounts.markedOnly}
                    </div>
                    <div className="text-zinc-400">Marked</div>
                  </div>
                  <div className="bg-white/5 border border-white/10 rounded-xl p-2.5">
                    <div className="text-lg font-bold text-zinc-200">
                      {paletteCounts.notAnswered + paletteCounts.notVisited}
                    </div>
                    <div className="text-zinc-400">Unanswered</div>
                  </div>
                </div>
                <div className="flex items-center gap-2.5 pt-1">
                  <button
                    onClick={() => setConfirmSubmitOpen(false)}
                    className="flex-1 py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-zinc-200 text-xs font-semibold border border-white/10"
                  >
                    Continue Test
                  </button>
                  <button
                    onClick={handleSubmitTest}
                    className="flex-1 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#05100a] text-xs font-bold"
                  >
                    Confirm Submit
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {mode === 'result' && submitResult && (
        <div className="flex-1 overflow-y-auto px-4 py-6">
          <div className="max-w-3xl mx-auto space-y-5">
            <div className="bg-[#0d0f15] border border-white/[0.08] rounded-2xl p-6 text-center space-y-2">
              <div className="w-14 h-14 mx-auto rounded-2xl bg-blue-500/15 border border-blue-500/30 flex items-center justify-center text-blue-400">
                <Award className="w-7 h-7" />
              </div>
              <h3 className="text-xl font-bold text-white">Test Submitted!</h3>
              <p className="text-3xl font-extrabold text-emerald-400 tabular-nums">
                {submitResult.summary.score}{' '}
                <span className="text-base font-semibold text-zinc-400">
                  / {submitResult.summary.totalMarks}
                </span>
              </p>
              <p className="text-xs text-zinc-400 inline-flex items-center gap-1.5">
                {submitResult.syncedToVidyagram ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Synced to your Vidyagram account</span>
                  </>
                ) : (
                  <span>Result saved locally on this device</span>
                )}
              </p>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-[#0d0f15] border border-emerald-500/20 rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-emerald-400">{submitResult.summary.correct}</p>
                <p className="text-xs text-zinc-400 mt-0.5">Correct</p>
              </div>
              <div className="bg-[#0d0f15] border border-rose-500/20 rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-rose-400">{submitResult.summary.incorrect}</p>
                <p className="text-xs text-zinc-400 mt-0.5">Incorrect</p>
              </div>
              <div className="bg-[#0d0f15] border border-white/[0.08] rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-zinc-300">{submitResult.summary.unattempted}</p>
                <p className="text-xs text-zinc-400 mt-0.5">Skipped</p>
              </div>
              <div className="bg-[#0d0f15] border border-blue-500/20 rounded-2xl p-4 text-center">
                <p className="text-2xl font-bold text-blue-400">{submitResult.summary.accuracy}%</p>
                <p className="text-xs text-zinc-400 mt-0.5">Accuracy</p>
              </div>
            </div>

            {submitResult.sectionBreakdown.length > 0 && (
              <div className="bg-[#0d0f15] border border-white/[0.08] rounded-2xl overflow-hidden">
                <div className="px-4 py-3 border-b border-white/[0.06] flex items-center justify-between">
                  <h4 className="text-sm font-semibold text-white">Section Breakdown</h4>
                  <span className="text-xs text-zinc-400">
                    Time: {formatTimer(submitResult.summary.timeSpentSecs)}
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left">
                    <thead className="bg-white/[0.03] text-zinc-400">
                      <tr>
                        <th className="px-4 py-2.5 font-semibold">Section</th>
                        <th className="px-3 py-2.5 font-semibold text-center">Right</th>
                        <th className="px-3 py-2.5 font-semibold text-center">Wrong</th>
                        <th className="px-3 py-2.5 font-semibold text-center">Skip</th>
                        <th className="px-4 py-2.5 font-semibold text-right">Score</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/[0.05]">
                      {submitResult.sectionBreakdown.map((sec) => (
                        <tr key={sec.sectionId}>
                          <td className="px-4 py-3 font-medium text-white">{sec.sectionName}</td>
                          <td className="px-3 py-3 text-center text-emerald-400 font-semibold">{sec.correct}</td>
                          <td className="px-3 py-3 text-center text-rose-400 font-semibold">{sec.incorrect}</td>
                          <td className="px-3 py-3 text-center text-zinc-400">{sec.unattempted}</td>
                          <td className="px-4 py-3 text-right font-bold text-white tabular-nums">
                            {sec.score}/{sec.maxMarks}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
              <button
                onClick={async () => {
                  setMode('solution');
                  if (solutionSections.length === 0) await loadSolutions();
                }}
                className="px-5 py-3 rounded-xl bg-white hover:bg-zinc-100 text-[#06070a] text-sm font-bold inline-flex items-center gap-2"
              >
                <BookOpen className="w-4 h-4" />
                <span>View Detailed Solutions</span>
              </button>
              <button
                onClick={handleStartTest}
                className="px-5 py-3 rounded-xl bg-[#151822] hover:bg-[#1d2130] text-zinc-200 border border-white/10 text-sm font-semibold inline-flex items-center gap-2"
              >
                <RotateCcw className="w-4 h-4" />
                <span>Reattempt</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {mode === 'solution' && (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden">
          <div className="shrink-0 bg-[#090b10] border-b border-white/[0.06] px-3 sm:px-5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto hide-scroll">
              {solutionSections.length > 1 &&
                solutionSections.map((sec, idx) => (
                  <button
                    key={sec.sectionId}
                    onClick={() => setSolutionSecIdx(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 ${
                      idx === solutionSecIdx
                        ? 'bg-blue-500/20 text-blue-300 border border-blue-500/35'
                        : 'bg-white/[0.04] text-zinc-400 border border-white/[0.06]'
                    }`}
                  >
                    {sec.sectionName}
                  </button>
                ))}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto hide-scroll">
              {(['all', 'correct', 'incorrect', 'skipped'] as SolutionFilter[]).map((f) => (
                <button
                  key={f}
                  onClick={() => setSolutionFilter(f)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold capitalize whitespace-nowrap shrink-0 ${
                    solutionFilter === f
                      ? 'bg-white text-[#06070a]'
                      : 'bg-white/[0.05] text-zinc-400 hover:text-white'
                  }`}
                >
                  {f}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-3 sm:px-5 py-5">
            <div className="max-w-3xl mx-auto space-y-4">
              {loadingSolutions ? (
                <div className="space-y-3">
                  {[1, 2, 3].map((n) => (
                    <div key={n} className="h-44 rounded-2xl bg-[#0d0f15] border border-white/[0.06] skel" />
                  ))}
                </div>
              ) : solutionError ? (
                <div className="bg-[#0d0f15] border border-rose-500/25 rounded-2xl p-8 text-center">
                  <AlertCircle className="w-8 h-8 text-rose-400 mx-auto mb-2" />
                  <p className="text-sm font-semibold text-white mb-1">Solutions Unavailable</p>
                  <p className="text-xs text-zinc-400 mb-4">{solutionError}</p>
                  <button
                    onClick={handleStartTest}
                    className="px-4 py-2 rounded-xl bg-white text-[#06070a] text-xs font-bold"
                  >
                    Attempt Test
                  </button>
                </div>
              ) : filteredSolutions.length === 0 ? (
                <div className="bg-[#0d0f15] border border-white/[0.07] rounded-2xl p-10 text-center text-sm text-zinc-400">
                  No questions match the "{solutionFilter}" filter.
                </div>
              ) : (
                filteredSolutions.map(({ q, idx }) => {
                  const userAns = String(answers[q.qid] || '').trim();
                  const correctAns = String(q.answerEn || q.answerHi || '').trim();
                  const isCorrect = Boolean(userAns && correctAns && userAns === correctAns);
                  const isWrong = Boolean(userAns && correctAns && userAns !== correctAns);
                  const opts = lang === 'hi' ? q.optionsHi : q.optionsEn;
                  const solHtml = (lang === 'hi' ? q.solutionHi : q.solutionEn) || q.solutionEn || '';

                  return (
                    <div
                      key={q.qid}
                      className="bg-[#0d0f15] border border-white/[0.08] rounded-2xl p-4 sm:p-5 space-y-3.5"
                    >
                      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-white/[0.06]">
                        <span className="text-xs sm:text-sm font-bold text-white">Q{idx + 1}</span>
                        {isCorrect ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400">
                            <CheckCircle2 className="w-3.5 h-3.5" /> Correct
                          </span>
                        ) : isWrong ? (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-400">
                            <XCircle className="w-3.5 h-3.5" /> Incorrect
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-xs font-semibold text-zinc-400">
                            <MinusCircle className="w-3.5 h-3.5" /> Skipped
                          </span>
                        )}
                      </div>

                      <div className="text-sm text-white leading-relaxed [&_img]:max-w-full [&_img]:bg-white [&_img]:p-1 [&_img]:rounded">
                        <SafeHtml html={(lang === 'hi' ? q.questionHi : q.questionEn) || q.questionEn} />
                      </div>

                      <div className="space-y-2">
                        {opts.map((optHtml, oIdx) => {
                          const val = String(oIdx + 1);
                          const isAnsOpt = correctAns === val;
                          const isUserOpt = userAns === val;
                          let cls = 'bg-white/[0.02] border-white/[0.07] text-zinc-300';
                          if (isAnsOpt) cls = 'bg-emerald-500/15 border-emerald-500/45 text-emerald-100';
                          else if (isUserOpt && !isAnsOpt) cls = 'bg-rose-500/15 border-rose-500/45 text-rose-100';
                          return (
                            <div
                              key={val}
                              className={`p-3 rounded-xl border text-xs sm:text-sm flex items-start gap-2.5 ${cls}`}
                            >
                              <span className="font-bold shrink-0">{OPTION_LABELS[oIdx] || val}.</span>
                              <div className="flex-1 min-w-0 [&_img]:max-w-full [&_img]:bg-white [&_img]:p-1 [&_img]:rounded">
                                <SafeHtml html={optHtml} />
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      {solHtml && (
                        <div className="bg-blue-500/[0.06] border border-blue-500/20 rounded-xl p-3.5 space-y-1.5">
                          <div className="text-[11px] font-bold uppercase tracking-wider text-blue-400">
                            Explanation
                          </div>
                          <div className="text-xs sm:text-sm text-zinc-200 leading-relaxed [&_img]:max-w-full [&_img]:bg-white [&_img]:p-1 [&_img]:rounded">
                            <SafeHtml html={solHtml} />
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
