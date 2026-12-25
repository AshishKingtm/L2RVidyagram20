export interface Batch {
  id: number | string;
  oldId?: string;
  title: string;
  thumbnail: string;
  category?: string;
  tag?: string;
}

export interface UserSession {
  sessionId: string;
  deviceId?: string;
  userId: string;
  loginId: string;
  mobile?: string;
  firstName?: string;
  syncedAt?: string;
  permanent?: boolean;
}

export interface AuthStatusResponse {
  connectedTo: string;
}

export interface AuthTokensPayload {
  accessToken?: string;
  accessTokenExpiresAt?: string;
}

export type MaterialType = 'FOLDER' | 'VIDEO' | 'PDF' | 'NOTES' | 'TEST' | string;

export interface AttachedPdf {
  id: string;
  title: string;
  pdf_link: string;
  sizeBytes?: number;
}

export interface ContentItem {
  id: string;
  parent_id?: string;
  Title?: string;
  title?: string;
  material_type: MaterialType;
  type?: MaterialType;
  thumbnail?: string;
  description?: string;
  event_date?: string;
  date_and_time?: string;
  duration?: string;
  duration_in_secs?: string;
  file_link?: string;
  pdf_link?: string;
  pdf_link2?: string;
  download_link?: string;
  class_pdfs?: AttachedPdf[];
  teacherName?: string;
  sizeBytes?: number;
  course_id?: string;
  live_status?: number | string;
  videos_count?: string | number;
  files_count?: string | number;
  tests_count?: string | number;
}

export interface VideoQuality {
  quality: string;
  url: string;
  player_url?: string;
}

export interface VideoDetails {
  success?: boolean;
  video_id: string;
  course_id: string;
  title: string;
  thumbnail?: string;
  decoded_video_link?: string;
  file_link?: string;
  player_url?: string;
  stream_type?: 'hls' | 'mp4' | 'youtube';
  qualities?: VideoQuality[];
  decoded_pdf_link?: string | null;
  source?: string;
}

export interface BreadcrumbItem {
  id: string;
  title: string;
}

export interface CourseTestItem {
  id: string;
  seriesId?: string;
  title: string;
  questions: number;
  marks: number;
  negativeMarks?: number;
  durationMins: number;
  isFree?: boolean;
  isBought?: boolean;
  isAttempted?: boolean;
  attemptedCount?: number;
  maxAttemptLimit?: number;
  isPause?: boolean;
  isRegistered?: boolean;
  bestScore?: number | null;
  score?: number | null;
  answered?: number | null;
  customTag?: string;
  year?: number;
  shift?: number;
  date?: string;
  liveFrom?: string;
  liveTo?: string;
  examName?: string;
  mainCategoryName?: string;
  testType?: string;
  isBilingual?: boolean;
  languages?: string[];
  classTitle?: string;
  classId?: string;
  packageId?: string;
  courseId?: string;
}

export interface CourseExtrasResponse {
  live: ContentItem[];
  recent: ContentItem[];
  tests: CourseTestItem[];
}

export interface TestCategory {
  id: string;
  name: string;
  logo?: string;
  packageCount: number;
}

export interface TestSeriesPackage {
  id: string;
  name: string;
  image: string;
  description?: string;
  price?: number | null;
  isFree: boolean;
  isBought: boolean;
  isCombo: boolean;
  comboPackages?: Array<Record<string, unknown>>;
  customTag?: string;
  mainCategoryId: string;
  testCount: number;
  freeCount: number;
  attemptPercentage: number;
  tabs: Array<{ tag?: string; count?: number } | string>;
  languages: string[];
}

export interface PackageTabsResponse {
  tabs: string[];
  types: Array<{ value: string; label: string }>;
  sections: Array<{ stage: string; kind: string; count: number }>;
  package: Record<string, unknown> | null;
}

export interface TestQuestion {
  qid: string;
  secId: string;
  topicId?: string;
  quesType: string;
  marks: number;
  negativeMarks: number;
  rawNegativeMarks?: number;
  questionEn: string;
  questionHi: string;
  optionsEn: string[];
  optionsHi: string[];
  passageEn?: string;
  passageHi?: string;
  answerEn?: string;
  answerHi?: string;
  solutionEn?: string;
  solutionHi?: string;
}

export interface TestSection {
  sectionId: string;
  sectionName: string;
  sectionTimeMins: number;
  seriesTimeMins: number;
  seriesName: string;
  isBilingual: boolean;
  questions: TestQuestion[];
}

export interface TestSectionBreakdown {
  sectionId: string;
  sectionName: string;
  total: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  score: number;
  maxMarks: number;
}

export interface TestSubmitResult {
  success: boolean;
  syncedToVidyagram?: boolean;
  attemptNumber?: number | null;
  summary: {
    totalQuestions: number;
    totalMarks: number;
    score: number;
    correct: number;
    incorrect: number;
    unattempted: number;
    attempted: number;
    accuracy: number;
    timeSpentSecs: number;
  };
  sectionBreakdown: TestSectionBreakdown[];
  solutions: TestSection[];
}

export interface LocalTestAttemptRecord {
  seriesId: string;
  title: string;
  testType: string;
  score: number;
  totalMarks: number;
  correct: number;
  incorrect: number;
  unattempted: number;
  totalQuestions: number;
  accuracy: number;
  timeSpentSecs: number;
  submittedAt: string;
  answers: Record<string, string>;
}
