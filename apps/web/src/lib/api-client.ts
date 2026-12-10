/**
 * API client for the browser.
 *
 * - The access token lives in memory only (never localStorage).
 * - The refresh token is an httpOnly cookie set by the API; every request
 *   is sent with credentials so the cookie travels with it.
 * - On a 401 the client tries one silent refresh and retries the request.
 * - Errors follow the API shape: { statusCode, code, message, details }.
 */
import type {
  ApiError,
  ApplyLateFinesResult,
  ApproveExpenseInput,
  AdjustStockInput,
  AttendanceStatus,
  BulkMarkEntryInput,
  ClassAttendance,
  ClassResults,
  ClassSubjectProgress,
  CollectionReport,
  CorrectStaffAttendanceInput,
  CreateAdvanceInput,
  CreateDiscountInput,
  CreateDateSheetRowInput,
  CreateExamInput,
  CreateExpenseCategoryInput,
  CreateExpenseInput,
  CreateFeeStructureInput,
  CreateInventoryItemInput,
  CreateInventoryVariantInput,
  CreateLateFineRuleInput,
  CreateLeaveInput,
  CreatePurchaseInput,
  CreateSaleInput,
  CreateSalaryStructureInput,
  CreateStudentInput,
  CreateSyllabusInput,
  CreateSyllabusTopicInput,
  CreateTeacherInput,
  CreateVendorInput,
  DashboardSummary,
  DecideLeaveInput,
  DefaulterRow,
  DocumentType,
  ExpenseMonthlyReport,
  ExpenseQuery,
  ExpenseStatus,
  ExpenseYearlyReport,
  Gender,
  GenerateInvoicesInput,
  GenerateInvoicesResult,
  GeneratePayrollInput,
  GuardianRelationship,
  HolidayType,
  InventoryBillingType,
  InventoryItemQuery,
  InventoryItemType,
  InventorySalesReport,
  InventorySaleStatus,
  InventoryValuationReport,
  IncomeVsExpensesChart,
  InvoiceStatus,
  LeaveStatus,
  LowStockRow,
  MarkAllPresentInput,
  MarkAttendanceInput,
  MarkAttendanceResult,
  MarkExpensePaidInput,
  MarkGridRow,
  MarkStaffAttendanceInput,
  MarkStaffAttendanceResult,
  MonthlyExpenseReportQuery,
  MonthlyReport,
  Paginated,
  PaymentMethod,
  PayrollReport,
  PromotionOverrideInput,
  PromotionPreviewInput,
  PromotionRuleInput,
  PromotionRunSummary,
  PublicAdvance,
  PublicAttendanceRecord,
  PublicClass,
  PublicDateSheet,
  PublicDiscount,
  PublicEnrollment,
  PublicExam,
  PublicExpense,
  PublicExpenseCategory,
  PublicFeeStructure,
  PublicGuardian,
  PublicHoliday,
  PublicInventoryItem,
  PublicInventorySale,
  PublicInvoice,
  PublicLateFineRule,
  PublicLeaveRequest,
  PublicMark,
  PublicPayment,
  PublicPayrollPayment,
  PublicPayrollRun,
  FinalResultCardData,
  PublicPayrollRunDetail,
  PublicPayslip,
  PublicPromotionRule,
  PublicPurchase,
  PublicResult,
  PublicSalaryStructure,
  PublicStaffAttendanceRecord,
  PublicStockMovement,
  PublicStudent,
  PublicStudentDocument,
  PublicSubject,
  PublicSyllabus,
  PublicSyllabusAttachment,
  PublicSyllabusTopic,
  PublicTeacher,
  PublicTeacherDetail,
  PublicUser,
  PublicVendor,
  PurchaseQuery,
  PurchaseStatus,
  RecordPayrollPaymentInput,
  RecordPaymentInput,
  ReorderSyllabusTopicsInput,
  ReportCardData,
  Role,
  SaleQuery,
  SetSyllabusTopicStatusInput,
  StaffAttendanceRoster,
  StaffTodaySummary,
  StockMovementType,
  StudentAttendanceHistory,
  StudentStatus,
  SyllabusProgressQuery,
  SyllabusQuery,
  TeacherAssignmentInput,
  TeacherAssignmentRow,
  TeacherStatus,
  TodaySummary,
  UpdateDiscountInput,
  UpdateDateSheetRowInput,
  UpdateExamInput,
  UpdateExpenseCategoryInput,
  UpdateExpenseInput,
  UpdateFeeStructureInput,
  UpdateInventoryItemInput,
  UpdateInventoryVariantInput,
  UpdateLateFineRuleInput,
  UpdateStudentInput,
  UpdateSyllabusInput,
  UpdateSyllabusTopicInput,
  UpdateTeacherInput,
  UpdateVendorInput,
  VoidSaleInput,
  YearlyExpenseReportQuery,
  CreateOnlineQuestionInput,
  CreateOnlineTestInput,  MarkTestAnswerInput,
  OnlineQuestionQuery,
  OnlineTestAttemptQuery,
  OnlineTestQuery,
  PublicAttemptTake,
  PublicOnlineQuestion,
  PublicOnlineTest,
  PublicOnlineTestAttempt,
  PublicOnlineTestAttemptSummary,
  SaveTestAnswerInput,
  SetOnlineTestQuestionsInput,
  StudentTestSummary,
  SubjectTestReport,
  SubjectTestReportQuery,
  TestClassReport,
  TestQuestionReport,
  UpdateOnlineQuestionInput,
  UpdateOnlineTestInput,
} from '@sms/shared';

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';

export class ApiClientError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(error: ApiError) {
    super(error.message);
    this.name = 'ApiClientError';
    this.status = error.statusCode;
    this.code = error.code;
    this.details = error.details;
  }
}

export interface AuthResponse {
  accessToken: string;
  expiresIn: number;
  user: {
    id: string;
    email: string;
    role: Role;
    firstName: string;
    lastName: string;
    mustChangePassword: boolean;
  };
}

export interface PublicSettings {
  schoolName: string;
  currency: string;
  dateFormat: string;
  timezone: string;
  academicYearName: string | null;
  invoiceDueDays: number;
  hasLogo: boolean;
  /** Server-side logo version (settings updatedAt, ms) — see the API. */
  logoVersion: number;
  address: string | null;
  phone: string | null;
  email: string | null;
}

export interface UpdateSettingsPayload {
  schoolName?: string;
  currency?: string;
  dateFormat?: string;
  timezone?: string;
  receiptFooter?: string | null;
  invoiceDueDays?: number;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  /** Phase 7 — bank details printed on fee receipts (empty by default). */
  bankName?: string | null;
  accountTitle?: string | null;
  bankIban?: string | null;
}

/** Public school logo URL (GET /settings/logo needs no login). */
export function settingsLogoUrl(): string {
  return `${API_URL}/settings/logo`;
}

export interface CreateUserPayload {
  email: string;
  password: string;
  role: Role;
  firstName: string;
  lastName: string;
  phone?: string;
}

export interface StudentDetail extends PublicStudent {
  guardians: PublicGuardian[];
  enrollments: PublicEnrollment[];
  documents: PublicStudentDocument[];
}

export interface GuardianLoginResult {
  guardianId: string;
  email: string;
  temporaryPassword?: string;
  loginReused?: boolean;
}

export interface CreateStudentResult extends StudentDetail {
  guardianLogins: GuardianLoginResult[];
  capacityWarning: boolean;
}

/** Section / class-subject shapes as embedded in PublicClass. */
export type PublicSection = PublicClass['sections'][number];
export type PublicClassSubject = PublicClass['subjects'][number];

export interface GuardianPayload {
  name: string;
  relationship: GuardianRelationship;
  phone?: string;
  whatsapp?: string;
  cnic?: string;
  email?: string;
  occupation?: string;
  address?: string;
  isPrimary?: boolean;
  canPickup?: boolean;
  createLogin?: boolean;
}

export interface UpdateGuardianPayload {
  name?: string;
  relationship?: GuardianRelationship;
  phone?: string | null;
  whatsapp?: string | null;
  cnic?: string | null;
  email?: string | null;
  occupation?: string | null;
  address?: string | null;
  isPrimary?: boolean;
  canPickup?: boolean;
}

export interface EnrollmentPayload {
  academicYearId?: string;
  classId: string;
  sectionId: string;
  rollNo?: number;
}

export interface UpdateEnrollmentPayload {
  classId?: string;
  sectionId?: string;
  rollNo?: number;
  status?: 'ACTIVE' | 'PROMOTED' | 'REPEATED' | 'LEFT';
}

export interface ImportRowError {
  row: number;
  field?: string;
  message: string;
}

export interface ImportPreviewRow {
  row: number;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: string;
  admissionNo: string | null;
  className: string;
  sectionName: string;
  guardianName: string | null;
  valid: boolean;
  errors: string[];
}

export interface ImportDryRunResult {
  totalRows: number;
  validRows: number;
  invalidRows: number;
  errors: ImportRowError[];
  preview: ImportPreviewRow[];
}

export interface ImportCommitResult {
  batchId: string;
  created: number;
  skipped: number;
  failed: number;
  errors: ImportRowError[];
}

export interface DownloadedFile {
  blob: Blob;
  filename: string;
}

export interface CreateClassPayload {
  academicYearId?: string;
  name: string;
  level: number;
  sections?: string[];
}

export interface CreateSectionPayload {
  name: string;
  capacity?: number;
  classTeacherId?: string | null;
}

export interface CreateSubjectPayload {
  name: string;
  code: string;
  isCore?: boolean;
}

export interface UpdateSubjectPayload {
  name?: string;
  code?: string;
  isCore?: boolean;
}

export interface AssignSubjectPayload {
  subjectId: string;
  teacherId?: string | null;
  maxMarks?: number;
  passMarks?: number;
}

export interface UpdateClassSubjectPayload {
  teacherId?: string | null;
  maxMarks?: number;
  passMarks?: number;
}

export interface UpdateUserPayload {
  email?: string;
  firstName?: string;
  lastName?: string;
  phone?: string | null;
  role?: Role;
  isActive?: boolean;
  password?: string;
}

type HttpMethod = 'GET' | 'POST' | 'PATCH' | 'DELETE';

/**
 * Phase 5 — no request may hang forever. Render's free tier sleeps after
 * 15 idle minutes, so the first request after a nap takes 30–60s while
 * the API wakes; a plain fetch would spin the button forever if the
 * wake stalls. 120s is generous for a cold start and still bounds the
 * wait; an abort surfaces as a friendly "timed out" error the UI shows
 * instead of a stuck spinner.
 */
const REQUEST_TIMEOUT_MS = 120_000;

function isTimeoutError(err: unknown): boolean {
  return (
    err instanceof DOMException && err.name === 'TimeoutError'
  ) || (err instanceof Error && err.name === 'TimeoutError');
}

function timeoutError(): ApiClientError {
  return new ApiClientError({
    statusCode: 408,
    code: 'TIMEOUT',
    message: 'The request timed out. The server may be waking up — please try again.',
  });
}

export class ApiClient {
  private accessToken: string | null = null;
  private refreshPromise: Promise<AuthResponse> | null = null;
  private onUnauthorized: (() => void) | null = null;

  setAccessToken(token: string | null): void {
    this.accessToken = token;
  }

  setOnUnauthorized(handler: (() => void) | null): void {
    this.onUnauthorized = handler;
  }

  private async request<T>(
    path: string,
    method: HttpMethod,
    body?: unknown,
    retry = true,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const headers: Record<string, string> = { 'Content-Type': 'application/json', ...extraHeaders };
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        credentials: 'include',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (isTimeoutError(err)) throw timeoutError();
      throw err;
    }
    // Phase 10 — a 401 retries through one silent refresh even when
    // there is no access token in memory yet: after a reload the token
    // is gone until the AuthProvider's mount refresh resolves, and a
    // protected fetch that races it must not fail outright — it refreshes
    // and retries instead of showing "session expired". The refresh call
    // itself runs with retry=false, so this cannot loop.
    if (res.status === 401 && retry) {
      try {
        const refreshed = await this.refresh();
        this.accessToken = refreshed.accessToken;
        return this.request<T>(path, method, body, false, extraHeaders);
      } catch {
        this.accessToken = null;
        this.onUnauthorized?.();
        throw new ApiClientError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Your session has expired. Please log in again.' });
      }
    }
    if (!res.ok) {
      const parsed = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiClientError(
        parsed ?? { statusCode: res.status, code: 'UNKNOWN', message: `Request failed (${res.status})` },
      );
    }
    return (await res.json()) as T;
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>(path, 'GET');
  }

  post<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, 'POST', body);
  }

  patch<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, 'PATCH', body);
  }

  delete<T>(path: string, body?: unknown): Promise<T> {
    return this.request<T>(path, 'DELETE', body);
  }

  /** POST/PATCH with a multipart/form-data body (file uploads). */
  private async requestForm<T>(path: string, method: 'POST' | 'PATCH', form: FormData, retry = true): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method,
        headers,
        body: form,
        credentials: 'include',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (isTimeoutError(err)) throw timeoutError();
      throw err;
    }
    if (res.status === 401 && retry) {
      try {
        const refreshed = await this.refresh();
        this.accessToken = refreshed.accessToken;
        return this.requestForm<T>(path, method, form, false);
      } catch {
        this.accessToken = null;
        this.onUnauthorized?.();
        throw new ApiClientError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Your session has expired. Please log in again.' });
      }
    }
    if (!res.ok) {
      const parsed = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiClientError(
        parsed ?? { statusCode: res.status, code: 'UNKNOWN', message: `Request failed (${res.status})` },
      );
    }
    return (await res.json()) as T;
  }

  /** GET that returns a file download (export, template, document). */
  private async requestBlob(path: string, retry = true): Promise<DownloadedFile> {
    const headers: Record<string, string> = {};
    if (this.accessToken) headers.Authorization = `Bearer ${this.accessToken}`;
    let res: Response;
    try {
      res = await fetch(`${API_URL}${path}`, {
        method: 'GET',
        headers,
        credentials: 'include',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (err) {
      if (isTimeoutError(err)) throw timeoutError();
      throw err;
    }
    if (res.status === 401 && retry) {
      try {
        const refreshed = await this.refresh();
        this.accessToken = refreshed.accessToken;
        return this.requestBlob(path, false);
      } catch {
        this.accessToken = null;
        this.onUnauthorized?.();
        throw new ApiClientError({ statusCode: 401, code: 'UNAUTHORIZED', message: 'Your session has expired. Please log in again.' });
      }
    }
    if (!res.ok) {
      const parsed = (await res.json().catch(() => null)) as ApiError | null;
      throw new ApiClientError(
        parsed ?? { statusCode: res.status, code: 'UNKNOWN', message: `Request failed (${res.status})` },
      );
    }
    const disposition = res.headers.get('Content-Disposition') ?? '';
    const filename = /filename="?([^";]+)"?/.exec(disposition)?.[1] ?? 'download';
    return { blob: await res.blob(), filename };
  }

  /** Trigger a browser download for a DownloadedFile. */
  static saveFile(file: DownloadedFile): void {
    const url = URL.createObjectURL(file.blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  // ── Auth ────────────────────────────────────────────────────────────────

  async login(email: string, password: string, rememberMe = true): Promise<AuthResponse> {
    const result = await this.request<AuthResponse>(
      '/auth/login',
      'POST',
      { email, password, rememberMe },
      false,
    );
    this.accessToken = result.accessToken;
    return result;
  }

  async refresh(): Promise<AuthResponse> {
    if (!this.refreshPromise) {
      this.refreshPromise = this.request<AuthResponse>('/auth/refresh', 'POST', undefined, false).finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  async logout(): Promise<void> {
    try {
      await this.request<{ message: string }>('/auth/logout', 'POST', undefined, false);
    } finally {
      this.accessToken = null;
    }
  }

  async me(): Promise<AuthResponse['user']> {
    return this.request('/auth/me', 'GET');
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<{ message: string }> {
    return this.request('/auth/change-password', 'POST', { currentPassword, newPassword });
  }

  async forgotPassword(email: string): Promise<{ message: string }> {
    return this.request('/auth/forgot-password', 'POST', { email }, false);
  }

  async resetPassword(token: string, password: string): Promise<{ message: string }> {
    return this.request('/auth/reset-password', 'POST', { token, password }, false);
  }

  // ── Settings / users ────────────────────────────────────────────────────

  async publicSettings(): Promise<PublicSettings> {
    return this.request('/settings/public', 'GET', undefined, false);
  }

  async getSettings(): Promise<Record<string, unknown>> {
    return this.request('/settings', 'GET');
  }

  async updateSettings(payload: UpdateSettingsPayload): Promise<Record<string, unknown>> {
    return this.request('/settings', 'PATCH', payload);
  }

  async uploadLogo(file: File): Promise<{ hasLogo: boolean; fileName: string }> {
    const form = new FormData();
    form.append('file', file);
    return this.requestForm('/settings/logo', 'POST', form);
  }

  async deleteLogo(): Promise<{ hasLogo: boolean }> {
    return this.request('/settings/logo', 'DELETE');
  }

  async listUsers(params: {
    page?: number;
    pageSize?: number;
    search?: string;
    role?: Role;
    isActive?: boolean;
  }): Promise<Paginated<PublicUser>> {
    const search = new URLSearchParams();
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    if (params.search) search.set('search', params.search);
    if (params.role) search.set('role', params.role);
    if (typeof params.isActive === 'boolean') search.set('isActive', String(params.isActive));
    const query = search.toString();
    return this.request(`/users${query ? `?${query}` : ''}`, 'GET');
  }

  async createUser(payload: CreateUserPayload): Promise<PublicUser> {
    return this.request('/users', 'POST', payload);
  }

  async updateUser(id: string, payload: UpdateUserPayload): Promise<PublicUser> {
    return this.request(`/users/${id}`, 'PATCH', payload);
  }

  async deactivateUser(id: string): Promise<PublicUser> {
    return this.request(`/users/${id}/deactivate`, 'POST');
  }

  async reactivateUser(id: string): Promise<PublicUser> {
    return this.request(`/users/${id}/reactivate`, 'POST');
  }

  // ── Students ────────────────────────────────────────────────────────────

  async listStudents(params: {
    page?: number;
    pageSize?: number;
    search?: string;
    classId?: string;
    sectionId?: string;
    status?: StudentStatus;
    gender?: Gender;
    academicYearId?: string;
    sort?: 'firstName' | 'lastName' | 'admissionNo' | 'admissionDate' | 'createdAt';
    order?: 'asc' | 'desc';
  }): Promise<Paginated<PublicStudent>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/students${query ? `?${query}` : ''}`, 'GET');
  }

  async getStudent(id: string): Promise<StudentDetail> {
    return this.request(`/students/${id}`, 'GET');
  }

  async createStudent(payload: CreateStudentInput): Promise<CreateStudentResult> {
    return this.request('/students', 'POST', payload);
  }

  async updateStudent(id: string, payload: UpdateStudentInput): Promise<PublicStudent> {
    return this.request(`/students/${id}`, 'PATCH', payload);
  }

  async deactivateStudent(id: string): Promise<PublicStudent> {
    return this.request(`/students/${id}/deactivate`, 'POST');
  }

  async reactivateStudent(id: string): Promise<PublicStudent> {
    return this.request(`/students/${id}/reactivate`, 'POST');
  }

  async restoreStudent(id: string): Promise<PublicStudent> {
    return this.request(`/students/${id}/restore`, 'POST');
  }

  async deleteStudent(id: string): Promise<void> {
    return this.request(`/students/${id}`, 'DELETE');
  }

  // ── Student profile photo (Phase 2 Step 5) ──────────────────────────────

  async uploadStudentPhoto(id: string, file: File): Promise<PublicStudent> {
    const form = new FormData();
    form.append('file', file);
    return this.requestForm(`/students/${id}/photo`, 'POST', form);
  }

  async downloadStudentPhoto(id: string): Promise<DownloadedFile> {
    return this.requestBlob(`/students/${id}/photo`);
  }

  async deleteStudentPhoto(id: string): Promise<PublicStudent> {
    return this.request(`/students/${id}/photo`, 'DELETE');
  }

  async addEnrollment(studentId: string, payload: EnrollmentPayload): Promise<PublicEnrollment> {
    return this.request(`/students/${studentId}/enrollments`, 'POST', payload);
  }

  async updateEnrollment(
    studentId: string,
    enrollmentId: string,
    payload: UpdateEnrollmentPayload,
  ): Promise<PublicEnrollment> {
    return this.request(`/students/${studentId}/enrollments/${enrollmentId}`, 'PATCH', payload);
  }

  // ── Guardians ───────────────────────────────────────────────────────────

  async listGuardians(studentId: string): Promise<PublicGuardian[]> {
    return this.request(`/students/${studentId}/guardians`, 'GET');
  }

  async addGuardian(
    studentId: string,
    payload: GuardianPayload,
  ): Promise<{ guardian: PublicGuardian; temporaryPassword?: string }> {
    return this.request(`/students/${studentId}/guardians`, 'POST', payload);
  }

  async updateGuardian(
    studentId: string,
    guardianId: string,
    payload: UpdateGuardianPayload,
  ): Promise<PublicGuardian> {
    return this.request(`/students/${studentId}/guardians/${guardianId}`, 'PATCH', payload);
  }

  async unlinkGuardian(studentId: string, guardianId: string): Promise<void> {
    return this.request(`/students/${studentId}/guardians/${guardianId}`, 'DELETE');
  }

  async createGuardianLogin(studentId: string, guardianId: string): Promise<GuardianLoginResult> {
    return this.request(`/students/${studentId}/guardians/${guardianId}/create-login`, 'POST');
  }

  // ── Student documents ───────────────────────────────────────────────────

  async listDocuments(studentId: string): Promise<PublicStudentDocument[]> {
    return this.request(`/students/${studentId}/documents`, 'GET');
  }

  async uploadDocument(studentId: string, type: DocumentType, file: File): Promise<PublicStudentDocument> {
    const form = new FormData();
    form.set('type', type);
    form.set('file', file);
    return this.requestForm(`/students/${studentId}/documents`, 'POST', form);
  }

  async verifyDocument(studentId: string, documentId: string): Promise<PublicStudentDocument> {
    return this.request(`/students/${studentId}/documents/${documentId}/verify`, 'POST');
  }

  async deleteDocument(studentId: string, documentId: string): Promise<void> {
    return this.request(`/students/${studentId}/documents/${documentId}`, 'DELETE');
  }

  async downloadDocument(studentId: string, documentId: string): Promise<DownloadedFile> {
    return this.requestBlob(`/students/${studentId}/documents/${documentId}/download`);
  }

  // ── Bulk import / export ────────────────────────────────────────────────

  async dryRunImport(file: File): Promise<ImportDryRunResult> {
    const form = new FormData();
    form.set('file', file);
    return this.requestForm('/students/import/dry-run', 'POST', form);
  }

  async commitImport(file: File): Promise<ImportCommitResult> {
    const form = new FormData();
    form.set('file', file);
    return this.requestForm('/students/import/commit', 'POST', form);
  }

  async downloadImportTemplate(): Promise<DownloadedFile> {
    return this.requestBlob('/students/import/template');
  }

  async downloadStudentExport(params: {
    search?: string;
    classId?: string;
    sectionId?: string;
    status?: StudentStatus;
    gender?: Gender;
    academicYearId?: string;
    sort?: 'firstName' | 'lastName' | 'admissionNo' | 'admissionDate' | 'createdAt';
    order?: 'asc' | 'desc';
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.requestBlob(`/students/export${query ? `?${query}` : ''}`);
  }

  // ── Classes / sections / subjects ───────────────────────────────────────

  async listClasses(academicYearId?: string): Promise<PublicClass[]> {
    const query = academicYearId ? `?academicYearId=${academicYearId}` : '';
    return this.request(`/classes${query}`, 'GET');
  }

  async createClass(payload: CreateClassPayload): Promise<PublicClass> {
    return this.request('/classes', 'POST', payload);
  }

  async updateClass(id: string, payload: { name?: string; level?: number }): Promise<PublicClass> {
    return this.request(`/classes/${id}`, 'PATCH', payload);
  }

  async deleteClass(id: string): Promise<void> {
    return this.request(`/classes/${id}`, 'DELETE');
  }

  async createSection(classId: string, payload: CreateSectionPayload): Promise<PublicSection> {
    return this.request(`/classes/${classId}/sections`, 'POST', payload);
  }

  async updateSection(
    classId: string,
    sectionId: string,
    payload: CreateSectionPayload,
  ): Promise<PublicSection> {
    return this.request(`/classes/${classId}/sections/${sectionId}`, 'PATCH', payload);
  }

  async deleteSection(classId: string, sectionId: string): Promise<void> {
    return this.request(`/classes/${classId}/sections/${sectionId}`, 'DELETE');
  }

  async listSubjects(): Promise<PublicSubject[]> {
    return this.request('/classes/subjects', 'GET');
  }

  async createSubject(payload: CreateSubjectPayload): Promise<PublicSubject> {
    return this.request('/classes/subjects', 'POST', payload);
  }

  /** Phase 4 — the API had PATCH /classes/subjects/:id, but the web client never exposed it. */
  async updateSubject(id: string, payload: UpdateSubjectPayload): Promise<PublicSubject> {
    return this.request(`/classes/subjects/${id}`, 'PATCH', payload);
  }

  async deleteSubject(id: string): Promise<void> {
    return this.request(`/classes/subjects/${id}`, 'DELETE');
  }

  async listClassSubjects(classId: string): Promise<PublicClassSubject[]> {
    return this.request(`/classes/${classId}/subjects`, 'GET');
  }

  async assignSubject(classId: string, payload: AssignSubjectPayload): Promise<PublicClassSubject> {
    return this.request(`/classes/${classId}/subjects`, 'POST', payload);
  }

  /** Phase 4 — the API had PATCH /classes/:id/subjects/:subjectId, but the web client never exposed it. */
  async updateClassSubject(
    classId: string,
    subjectId: string,
    payload: UpdateClassSubjectPayload,
  ): Promise<PublicClassSubject> {
    return this.request(`/classes/${classId}/subjects/${subjectId}`, 'PATCH', payload);
  }

  async removeClassSubject(classId: string, subjectId: string): Promise<void> {
    return this.request(`/classes/${classId}/subjects/${subjectId}`, 'DELETE');
  }

  // ── Attendance (Module 3) ───────────────────────────────────────────────

  async getClassAttendance(params: {
    classId: string;
    sectionId: string;
    date: string;
    academicYearId?: string;
  }): Promise<ClassAttendance> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.request(`/attendance/class?${search.toString()}`, 'GET');
  }

  async markAttendance(payload: MarkAttendanceInput): Promise<MarkAttendanceResult> {
    return this.request('/attendance/mark', 'POST', payload);
  }

  async markAllPresent(payload: MarkAllPresentInput): Promise<MarkAttendanceResult> {
    return this.request('/attendance/mark-all-present', 'POST', payload);
  }

  async correctAttendance(
    id: string,
    payload: { status?: AttendanceStatus; note?: string | null; reason: string },
  ): Promise<PublicAttendanceRecord> {
    return this.request(`/attendance/${id}`, 'PATCH', payload);
  }

  async getStudentAttendance(
    studentId: string,
    params?: { from?: string; to?: string; academicYearId?: string },
  ): Promise<StudentAttendanceHistory> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/attendance/student/${studentId}${query ? `?${query}` : ''}`, 'GET');
  }

  // ── Holidays (Phase 2 Step 4) ───────────────────────────────────────────

  async listHolidays(params?: {
    academicYearId?: string;
    from?: string;
    to?: string;
  }): Promise<PublicHoliday[]> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/holidays${query ? `?${query}` : ''}`, 'GET');
  }

  async listHolidayYears(): Promise<
    { id: string; name: string; isCurrent: boolean; startDate: string; endDate: string }[]
  > {
    return this.request('/holidays/years', 'GET');
  }

  async createHoliday(payload: {
    name: string;
    type: HolidayType;
    startDate: string;
    endDate: string;
    academicYearId?: string;
  }): Promise<PublicHoliday> {
    return this.request('/holidays', 'POST', payload);
  }

  async updateHoliday(
    id: string,
    payload: { name?: string; type?: HolidayType; startDate?: string; endDate?: string },
  ): Promise<PublicHoliday> {
    return this.request(`/holidays/${id}`, 'PATCH', payload);
  }

  async deleteHoliday(id: string): Promise<void> {
    return this.request(`/holidays/${id}`, 'DELETE');
  }

  async getMonthlyReport(params: {
    classId: string;
    sectionId: string;
    year: number;
    month: number;
    academicYearId?: string;
  }): Promise<MonthlyReport> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.request(`/attendance/reports/monthly?${search.toString()}`, 'GET');
  }

  async downloadMonthlyReport(params: {
    classId: string;
    sectionId: string;
    year: number;
    month: number;
    academicYearId?: string;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.requestBlob(`/attendance/reports/monthly/export?${search.toString()}`);
  }

  async getTodaySummary(): Promise<TodaySummary> {
    return this.request('/attendance/today', 'GET');
  }

  // ── Fees (Module 4) ─────────────────────────────────────────────────────

  async listFeeStructures(params?: { academicYearId?: string; classId?: string }): Promise<PublicFeeStructure[]> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/fees/structures${query ? `?${query}` : ''}`, 'GET');
  }

  async createFeeStructure(payload: CreateFeeStructureInput): Promise<PublicFeeStructure> {
    return this.request('/fees/structures', 'POST', payload);
  }

  async updateFeeStructure(id: string, payload: UpdateFeeStructureInput): Promise<PublicFeeStructure> {
    return this.request(`/fees/structures/${id}`, 'PATCH', payload);
  }

  async deleteFeeStructure(id: string): Promise<{ message: string }> {
    return this.request(`/fees/structures/${id}`, 'DELETE');
  }

  async listDiscounts(params?: {
    studentId?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PublicDiscount>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/fees/discounts${query ? `?${query}` : ''}`, 'GET');
  }

  async createDiscount(payload: CreateDiscountInput): Promise<PublicDiscount> {
    return this.request('/fees/discounts', 'POST', payload);
  }

  async updateDiscount(id: string, payload: UpdateDiscountInput): Promise<PublicDiscount> {
    return this.request(`/fees/discounts/${id}`, 'PATCH', payload);
  }

  async deleteDiscount(id: string): Promise<{ message: string }> {
    return this.request(`/fees/discounts/${id}`, 'DELETE');
  }

  async listLateFineRules(): Promise<PublicLateFineRule[]> {
    return this.request('/fees/late-fine-rules', 'GET');
  }

  async createLateFineRule(payload: CreateLateFineRuleInput): Promise<PublicLateFineRule> {
    return this.request('/fees/late-fine-rules', 'POST', payload);
  }

  async updateLateFineRule(id: string, payload: UpdateLateFineRuleInput): Promise<PublicLateFineRule> {
    return this.request(`/fees/late-fine-rules/${id}`, 'PATCH', payload);
  }

  async deleteLateFineRule(id: string): Promise<{ message: string }> {
    return this.request(`/fees/late-fine-rules/${id}`, 'DELETE');
  }

  async generateInvoices(payload: GenerateInvoicesInput): Promise<GenerateInvoicesResult> {
    return this.request('/fees/invoices/generate', 'POST', payload);
  }

  async applyLateFines(payload: { academicYearId?: string; asOfDate?: string }): Promise<ApplyLateFinesResult> {
    return this.request('/fees/invoices/apply-late-fines', 'POST', payload);
  }

  async listInvoices(params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    classId?: string;
    sectionId?: string;
    studentId?: string;
    period?: string;
    status?: InvoiceStatus;
    academicYearId?: string;
    sort?: 'issueDate' | 'dueDate' | 'totalMinor' | 'invoiceNo';
    order?: 'asc' | 'desc';
  }): Promise<Paginated<PublicInvoice>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/fees/invoices${query ? `?${query}` : ''}`, 'GET');
  }

  async getInvoice(id: string): Promise<PublicInvoice> {
    return this.request(`/fees/invoices/${id}`, 'GET');
  }

  async voidInvoice(id: string, reason: string): Promise<PublicInvoice> {
    return this.request(`/fees/invoices/${id}/void`, 'POST', { reason });
  }

  async addInvoiceItem(
    id: string,
    payload: { description: string; amountMinor: number; sourceType: 'FEE' | 'INVENTORY'; sourceId?: string },
  ): Promise<PublicInvoice> {
    return this.request(`/fees/invoices/${id}/items`, 'POST', payload);
  }

  /**
   * Record a payment. A fresh idempotency key is sent with every call so
   * a double-click or a retried request never records the same payment twice.
   */
  async recordPayment(payload: RecordPaymentInput, idempotencyKey?: string): Promise<PublicPayment> {
    const key = idempotencyKey ?? (typeof crypto !== 'undefined' ? crypto.randomUUID() : undefined);
    return this.request('/fees/payments', 'POST', payload, true, key ? { 'Idempotency-Key': key } : undefined);
  }

  async listPayments(params?: {
    page?: number;
    pageSize?: number;
    invoiceId?: string;
    method?: PaymentMethod;
    from?: string;
    to?: string;
    academicYearId?: string;
  }): Promise<Paginated<PublicPayment>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/fees/payments${query ? `?${query}` : ''}`, 'GET');
  }

  async voidPayment(id: string, reason: string): Promise<PublicPayment> {
    return this.request(`/fees/payments/${id}/void`, 'POST', { reason });
  }

  async downloadReceipt(receiptId: string): Promise<DownloadedFile> {
    return this.requestBlob(`/fees/receipts/${receiptId}/download`);
  }

  async listDefaulters(params?: {
    page?: number;
    pageSize?: number;
    classId?: string;
    academicYearId?: string;
    sort?: 'amount' | 'daysOverdue';
    order?: 'asc' | 'desc';
  }): Promise<Paginated<DefaulterRow>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/fees/defaulters${query ? `?${query}` : ''}`, 'GET');
  }

  async getCollectionReport(params?: {
    academicYearId?: string;
    classId?: string;
    from?: string;
    to?: string;
  }): Promise<CollectionReport> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/fees/reports/collections${query ? `?${query}` : ''}`, 'GET');
  }

  async downloadCollectionReport(params?: {
    academicYearId?: string;
    classId?: string;
    from?: string;
    to?: string;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.requestBlob(`/fees/reports/collections/export?${search.toString()}`);
  }

  // ── Results & Promotion (Module 5) ─────────────────────────────────────

  async listExams(params?: { academicYearId?: string; termId?: string; status?: string }): Promise<PublicExam[]> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/results/exams${query ? `?${query}` : ''}`, 'GET');
  }

  async getExam(id: string): Promise<PublicExam> {
    return this.request(`/results/exams/${id}`, 'GET');
  }

  async createExam(payload: CreateExamInput): Promise<PublicExam> {
    return this.request('/results/exams', 'POST', payload);
  }

  async updateExam(id: string, payload: UpdateExamInput): Promise<PublicExam> {
    return this.request(`/results/exams/${id}`, 'PATCH', payload);
  }

  async deleteExam(id: string): Promise<void> {
    return this.request(`/results/exams/${id}`, 'DELETE');
  }

  async setExamSubjects(
    id: string,
    subjects: { subjectId: string; maxMarks?: number }[],
  ): Promise<PublicExam> {
    return this.request(`/results/exams/${id}/subjects`, 'POST', { subjects });
  }

  async openExam(id: string): Promise<PublicExam> {
    return this.request(`/results/exams/${id}/open`, 'POST');
  }

  async lockExam(id: string): Promise<PublicExam> {
    return this.request(`/results/exams/${id}/lock`, 'POST');
  }

  async publishExam(id: string): Promise<PublicExam> {
    return this.request(`/results/exams/${id}/publish`, 'POST');
  }

  async unlockExam(id: string, reason: string): Promise<PublicExam> {
    return this.request(`/results/exams/${id}/unlock`, 'POST', { reason });
  }

  async getMarkGrid(
    examId: string,
    params: { classId: string; subjectId: string; sectionId?: string },
  ): Promise<{ exam: PublicExam; rows: MarkGridRow[] }> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.request(`/results/exams/${examId}/marks?${search.toString()}`, 'GET');
  }

  async saveMarksBulk(examId: string, payload: BulkMarkEntryInput): Promise<BulkMarkResult> {
    return this.request(`/results/exams/${examId}/marks/bulk`, 'POST', payload);
  }

  async correctMark(
    markId: string,
    payload: { marksObtained?: number; isAbsent?: boolean; reason: string },
  ): Promise<PublicMark> {
    return this.request(`/results/marks/${markId}`, 'PATCH', payload);
  }

  async getClassResults(
    examId: string,
    params: { classId: string; sectionId?: string },
  ): Promise<ClassResults> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.request(`/results/exams/${examId}/results?${search.toString()}`, 'GET');
  }

  async getStudentResults(studentId: string, examId?: string): Promise<PublicResult[]> {
    const query = examId ? `?examId=${examId}` : '';
    return this.request(`/results/students/${studentId}${query}`, 'GET');
  }

  async getReportCard(studentId: string, examId: string): Promise<ReportCardData> {
    return this.request(`/results/students/${studentId}/report-card?examId=${examId}`, 'GET');
  }

  async getFinalResultCard(studentId: string, academicYearId?: string): Promise<FinalResultCardData> {
    const query = academicYearId ? `?academicYearId=${academicYearId}` : '';
    return this.request(`/results/students/${studentId}/final-result${query}`, 'GET');
  }

  async downloadReportCard(examId: string, studentId: string): Promise<DownloadedFile> {
    return this.requestBlob(`/results/exams/${examId}/report-cards/${studentId}`);
  }

  // ── Exam Date Sheets (Phase 9) ────────────────────────────────────────

  async getDateSheet(examId: string, classId?: string): Promise<PublicDateSheet> {
    return this.request(
      `/results/exams/${examId}/date-sheet${classId ? `?classId=${classId}` : ''}`,
      'GET',
    );
  }

  async createDateSheet(examId: string): Promise<PublicDateSheet> {
    return this.request(`/results/exams/${examId}/date-sheet`, 'POST');
  }

  async deleteDateSheet(examId: string): Promise<{ deleted: boolean }> {
    return this.request(`/results/exams/${examId}/date-sheet`, 'DELETE');
  }

  async publishDateSheet(examId: string): Promise<PublicDateSheet> {
    return this.request(`/results/exams/${examId}/date-sheet/publish`, 'POST');
  }

  async unpublishDateSheet(examId: string): Promise<PublicDateSheet> {
    return this.request(`/results/exams/${examId}/date-sheet/unpublish`, 'POST');
  }

  async addDateSheetRow(
    examId: string,
    payload: CreateDateSheetRowInput,
  ): Promise<PublicDateSheet> {
    return this.request(`/results/exams/${examId}/date-sheet/rows`, 'POST', payload);
  }

  async updateDateSheetRow(
    examId: string,
    rowId: string,
    payload: UpdateDateSheetRowInput,
  ): Promise<PublicDateSheet> {
    return this.request(`/results/exams/${examId}/date-sheet/rows/${rowId}`, 'PATCH', payload);
  }

  async deleteDateSheetRow(examId: string, rowId: string): Promise<PublicDateSheet> {
    return this.request(`/results/exams/${examId}/date-sheet/rows/${rowId}`, 'DELETE');
  }

  async listPromotionYears(): Promise<
    {
      id: string;
      name: string;
      startDate: string;
      endDate: string;
      isCurrent: boolean;
      status: string;
      terms: { id: string; name: string; sequence: number; startDate: string; endDate: string }[];
    }[]
  > {
    return this.request('/promotion/years', 'GET');
  }

  async getPromotionRule(academicYearId: string, classId: string): Promise<PublicPromotionRule> {
    return this.request(
      `/promotion/rules?academicYearId=${academicYearId}&classId=${classId}`,
      'GET',
    );
  }

  async upsertPromotionRule(payload: PromotionRuleInput): Promise<PublicPromotionRule> {
    return this.request('/promotion/rules', 'POST', payload);
  }

  async previewPromotion(payload: PromotionPreviewInput): Promise<PromotionRunSummary> {
    return this.request('/promotion/runs/preview', 'POST', payload);
  }

  async listPromotionRuns(): Promise<PromotionRunSummary[]> {
    return this.request('/promotion/runs', 'GET');
  }

  async getPromotionRun(id: string): Promise<PromotionRunSummary> {
    return this.request(`/promotion/runs/${id}`, 'GET');
  }

  async overridePromotionDecision(
    runId: string,
    decisionId: string,
    payload: PromotionOverrideInput,
  ): Promise<PromotionRunSummary> {
    return this.request(`/promotion/runs/${runId}/decisions/${decisionId}`, 'PATCH', payload);
  }

  async confirmPromotionRun(id: string): Promise<PromotionRunSummary> {
    return this.request(`/promotion/runs/${id}/confirm`, 'POST');
  }

  async cancelPromotionRun(id: string): Promise<PromotionRunSummary> {
    return this.request(`/promotion/runs/${id}/cancel`, 'POST');
  }

  // ── Teachers & Salaries (Module 6) ──────────────────────────────────────

  async listTeachers(params: {
    q?: string;
    subjectId?: string;
    classId?: string;
    status?: TeacherStatus;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PublicTeacher>> {
    const search = new URLSearchParams();
    if (params.q) search.set('q', params.q);
    if (params.subjectId) search.set('subjectId', params.subjectId);
    if (params.classId) search.set('classId', params.classId);
    if (params.status) search.set('status', params.status);
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const query = search.toString();
    return this.request(`/teachers${query ? `?${query}` : ''}`, 'GET');
  }

  async getTeacher(id: string): Promise<PublicTeacherDetail> {
    return this.request(`/teachers/${id}`, 'GET');
  }

  // ── Teacher profile photo (Phase 2 Step 5) ──────────────────────────────

  async uploadTeacherPhoto(id: string, file: File): Promise<PublicTeacher> {
    const form = new FormData();
    form.append('file', file);
    return this.requestForm(`/teachers/${id}/photo`, 'POST', form);
  }

  async downloadTeacherPhoto(id: string): Promise<DownloadedFile> {
    return this.requestBlob(`/teachers/${id}/photo`);
  }

  async deleteTeacherPhoto(id: string): Promise<PublicTeacher> {
    return this.request(`/teachers/${id}/photo`, 'DELETE');
  }

  async createTeacher(
    payload: CreateTeacherInput,
  ): Promise<{ teacher: PublicTeacher; temporaryPassword?: string }> {
    return this.request('/teachers', 'POST', payload);
  }

  async updateTeacher(id: string, payload: UpdateTeacherInput): Promise<PublicTeacher> {
    return this.request(`/teachers/${id}`, 'PATCH', payload);
  }

  async deleteTeacher(id: string): Promise<{ message: string }> {
    return this.request(`/teachers/${id}`, 'DELETE');
  }

  async assignTeacher(
    id: string,
    payload: TeacherAssignmentInput,
  ): Promise<{ assignments: TeacherAssignmentRow[] }> {
    return this.request(`/teachers/${id}/assignments`, 'POST', payload);
  }

  async unassignTeacher(
    id: string,
    payload: TeacherAssignmentInput,
  ): Promise<{ assignments: TeacherAssignmentRow[] }> {
    return this.request(`/teachers/${id}/assignments`, 'DELETE', payload);
  }

  async listSalaryStructures(id: string): Promise<PublicSalaryStructure[]> {
    return this.request(`/teachers/${id}/salary-structures`, 'GET');
  }

  async createSalaryStructure(
    id: string,
    payload: CreateSalaryStructureInput,
  ): Promise<PublicSalaryStructure> {
    return this.request(`/teachers/${id}/salary-structures`, 'POST', payload);
  }

  async listAdvances(id: string): Promise<PublicAdvance[]> {
    return this.request(`/teachers/${id}/advances`, 'GET');
  }

  async createAdvance(id: string, payload: CreateAdvanceInput): Promise<PublicAdvance> {
    return this.request(`/teachers/${id}/advances`, 'POST', payload);
  }

  async cancelAdvance(id: string, advanceId: string, reason?: string): Promise<PublicAdvance> {
    return this.request(`/teachers/${id}/advances/${advanceId}/cancel`, 'POST', { reason });
  }

  async getStaffRoster(date: string): Promise<StaffAttendanceRoster> {
    return this.request(`/teachers/attendance/roster?date=${date}`, 'GET');
  }

  async markStaffAttendance(payload: MarkStaffAttendanceInput): Promise<MarkStaffAttendanceResult> {
    return this.request('/teachers/attendance/mark', 'POST', payload);
  }

  async markAllStaffPresent(date: string): Promise<MarkStaffAttendanceResult> {
    return this.request('/teachers/attendance/mark-all-present', 'POST', { date });
  }

  async getStaffToday(): Promise<StaffTodaySummary> {
    return this.request('/teachers/attendance/today', 'GET');
  }

  async correctStaffAttendance(
    id: string,
    payload: CorrectStaffAttendanceInput,
  ): Promise<PublicStaffAttendanceRecord> {
    return this.request(`/teachers/attendance/${id}`, 'PATCH', payload);
  }

  async listLeaves(params: {
    staffProfileId?: string;
    status?: LeaveStatus;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PublicLeaveRequest>> {
    const search = new URLSearchParams();
    if (params.staffProfileId) search.set('staffProfileId', params.staffProfileId);
    if (params.status) search.set('status', params.status);
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const query = search.toString();
    return this.request(`/teachers/leave${query ? `?${query}` : ''}`, 'GET');
  }

  async createLeave(payload: CreateLeaveInput): Promise<PublicLeaveRequest> {
    return this.request('/teachers/leave', 'POST', payload);
  }

  async approveLeave(id: string, payload?: DecideLeaveInput): Promise<PublicLeaveRequest> {
    return this.request(`/teachers/leave/${id}/approve`, 'POST', payload ?? {});
  }

  async rejectLeave(id: string, payload?: DecideLeaveInput): Promise<PublicLeaveRequest> {
    return this.request(`/teachers/leave/${id}/reject`, 'POST', payload ?? {});
  }

  async cancelLeave(id: string, reason?: string): Promise<PublicLeaveRequest> {
    return this.request(`/teachers/leave/${id}/cancel`, 'POST', { reason });
  }

  async generatePayroll(
    payload: GeneratePayrollInput,
  ): Promise<{ run: PublicPayrollRunDetail; created: boolean }> {
    return this.request('/payroll/runs/generate', 'POST', payload);
  }

  async listPayrollRuns(params: {
    academicYearId?: string;
    year?: number;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PublicPayrollRun>> {
    const search = new URLSearchParams();
    if (params.academicYearId) search.set('academicYearId', params.academicYearId);
    if (params.year) search.set('year', String(params.year));
    if (params.page) search.set('page', String(params.page));
    if (params.pageSize) search.set('pageSize', String(params.pageSize));
    const query = search.toString();
    return this.request(`/payroll/runs${query ? `?${query}` : ''}`, 'GET');
  }

  async getPayrollRun(id: string): Promise<PublicPayrollRunDetail> {
    return this.request(`/payroll/runs/${id}`, 'GET');
  }

  async approvePayrollRun(id: string): Promise<PublicPayrollRunDetail> {
    return this.request(`/payroll/runs/${id}/approve`, 'POST', {});
  }

  async reopenPayrollRun(id: string): Promise<PublicPayrollRunDetail> {
    return this.request(`/payroll/runs/${id}/reopen`, 'POST', {});
  }

  async deletePayrollRun(id: string): Promise<{ message: string }> {
    return this.request(`/payroll/runs/${id}`, 'DELETE');
  }

  async getPayslip(id: string): Promise<{ payslip: PublicPayslip; payments: PublicPayrollPayment[] }> {
    return this.request(`/payroll/payslips/${id}`, 'GET');
  }

  async recordPayrollPayment(
    id: string,
    payload: RecordPayrollPaymentInput,
    idempotencyKey?: string,
  ): Promise<{ payslip: PublicPayslip; payment: PublicPayrollPayment }> {
    return this.request(
      `/payroll/payslips/${id}/payments`,
      'POST',
      payload,
      true,
      idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : undefined,
    );
  }

  async voidPayrollPayment(
    id: string,
    reason: string,
  ): Promise<{ payslip: PublicPayslip; payment: PublicPayrollPayment }> {
    return this.request(`/payroll/payments/${id}/void`, 'POST', { reason });
  }

  async downloadPayslip(id: string): Promise<DownloadedFile> {
    return this.requestBlob(`/payroll/payslips/${id}/download`);
  }

  async getPayrollReport(month: number, year: number): Promise<PayrollReport> {
    return this.request(`/payroll/reports/monthly?month=${month}&year=${year}`, 'GET');
  }

  // ── Expenses (Module 7) ───────────────────────────────────────────────────

  async listExpenseCategories(): Promise<PublicExpenseCategory[]> {
    return this.request('/expenses/categories', 'GET');
  }

  async createExpenseCategory(payload: CreateExpenseCategoryInput): Promise<PublicExpenseCategory> {
    return this.request('/expenses/categories', 'POST', payload);
  }

  async updateExpenseCategory(
    id: string,
    payload: UpdateExpenseCategoryInput,
  ): Promise<PublicExpenseCategory> {
    return this.request(`/expenses/categories/${id}`, 'PATCH', payload);
  }

  async deleteExpenseCategory(id: string): Promise<PublicExpenseCategory> {
    return this.request(`/expenses/categories/${id}`, 'DELETE');
  }

  async listVendors(): Promise<PublicVendor[]> {
    return this.request('/expenses/vendors', 'GET');
  }

  async createVendor(payload: CreateVendorInput): Promise<PublicVendor> {
    return this.request('/expenses/vendors', 'POST', payload);
  }

  async updateVendor(id: string, payload: UpdateVendorInput): Promise<PublicVendor> {
    return this.request(`/expenses/vendors/${id}`, 'PATCH', payload);
  }

  async deleteVendor(id: string): Promise<PublicVendor> {
    return this.request(`/expenses/vendors/${id}`, 'DELETE');
  }

  async listExpenses(params?: {
    categoryId?: string;
    vendorId?: string;
    status?: ExpenseStatus;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
    sort?: ExpenseQuery['sort'];
    order?: ExpenseQuery['order'];
  }): Promise<
    Paginated<PublicExpense> & {
      totals: {
        reportableTotalMinor: number;
        reportableCount: number;
        pendingTotalMinor: number;
        pendingCount: number;
      };
    }
  > {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/expenses${query ? `?${query}` : ''}`, 'GET');
  }

  async getExpense(id: string): Promise<PublicExpense> {
    return this.request(`/expenses/${id}`, 'GET');
  }

  async createExpense(payload: CreateExpenseInput): Promise<PublicExpense> {
    return this.request('/expenses', 'POST', payload);
  }

  async updateExpense(id: string, payload: UpdateExpenseInput): Promise<PublicExpense> {
    return this.request(`/expenses/${id}`, 'PATCH', payload);
  }

  async approveExpense(id: string, payload?: ApproveExpenseInput): Promise<PublicExpense> {
    return this.request(`/expenses/${id}/approve`, 'POST', payload ?? {});
  }

  async rejectExpense(id: string, reason: string): Promise<PublicExpense> {
    return this.request(`/expenses/${id}/reject`, 'POST', { reason });
  }

  async markExpensePaid(id: string, payload?: MarkExpensePaidInput): Promise<PublicExpense> {
    return this.request(`/expenses/${id}/mark-paid`, 'POST', payload ?? {});
  }

  async voidExpense(id: string, reason: string): Promise<PublicExpense> {
    return this.request(`/expenses/${id}/void`, 'POST', { reason });
  }

  async uploadExpenseReceipt(id: string, file: File): Promise<PublicExpense> {
    const form = new FormData();
    form.append('file', file);
    return this.requestForm(`/expenses/${id}/receipt`, 'POST', form);
  }

  async downloadExpenseReceipt(id: string): Promise<DownloadedFile> {
    return this.requestBlob(`/expenses/${id}/receipt/download`);
  }

  async deleteExpenseReceipt(id: string): Promise<PublicExpense> {
    return this.request(`/expenses/${id}/receipt`, 'DELETE');
  }

  async downloadExpenses(params?: {
    categoryId?: string;
    vendorId?: string;
    status?: ExpenseStatus;
    from?: string;
    to?: string;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.requestBlob(`/expenses/export?${search.toString()}`);
  }

  async getMonthlyExpenseReport(params: MonthlyExpenseReportQuery): Promise<ExpenseMonthlyReport> {
    return this.request(
      `/expenses/reports/monthly?year=${params.year}&month=${params.month}`,
      'GET',
    );
  }

  async getYearlyExpenseReport(params: YearlyExpenseReportQuery): Promise<ExpenseYearlyReport> {
    return this.request(`/expenses/reports/yearly?year=${params.year}`, 'GET');
  }

  async downloadMonthlyExpenseReport(params: {
    year: number;
    month: number;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    search.set('year', String(params.year));
    search.set('month', String(params.month));
    if (params.format) search.set('format', params.format);
    return this.requestBlob(`/expenses/reports/monthly/export?${search.toString()}`);
  }

  async downloadYearlyExpenseReport(params: {
    year: number;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    search.set('year', String(params.year));
    if (params.format) search.set('format', params.format);
    return this.requestBlob(`/expenses/reports/yearly/export?${search.toString()}`);
  }

  // ── Inventory (Module 8) ──────────────────────────────────────────────────

  async listInventoryItems(params?: {
    page?: number;
    pageSize?: number;
    search?: string;
    type?: InventoryItemType;
    category?: string;
    lowStockOnly?: boolean;
    includeInactive?: boolean;
    sort?: InventoryItemQuery['sort'];
    order?: InventoryItemQuery['order'];
  }): Promise<Paginated<PublicInventoryItem>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/inventory/items${query ? `?${query}` : ''}`, 'GET');
  }

  async getInventoryItem(id: string): Promise<PublicInventoryItem> {
    return this.request(`/inventory/items/${id}`, 'GET');
  }

  async createInventoryItem(payload: CreateInventoryItemInput): Promise<PublicInventoryItem> {
    return this.request('/inventory/items', 'POST', payload);
  }

  async updateInventoryItem(
    id: string,
    payload: UpdateInventoryItemInput,
  ): Promise<PublicInventoryItem> {
    return this.request(`/inventory/items/${id}`, 'PATCH', payload);
  }

  async createInventoryVariant(
    itemId: string,
    payload: CreateInventoryVariantInput,
  ): Promise<PublicInventoryItem> {
    return this.request(`/inventory/items/${itemId}/variants`, 'POST', payload);
  }

  async updateInventoryVariant(
    variantId: string,
    payload: UpdateInventoryVariantInput,
  ): Promise<PublicInventoryItem> {
    return this.request(`/inventory/variants/${variantId}`, 'PATCH', payload);
  }

  async listStockMovements(params?: {
    itemId?: string;
    variantId?: string;
    type?: StockMovementType;
    saleId?: string;
    purchaseId?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
  }): Promise<Paginated<PublicStockMovement>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/inventory/movements${query ? `?${query}` : ''}`, 'GET');
  }

  async listLowStock(): Promise<LowStockRow[]> {
    return this.request('/inventory/low-stock', 'GET');
  }

  async adjustStock(payload: AdjustStockInput): Promise<PublicStockMovement> {
    return this.request('/inventory/adjustments', 'POST', payload);
  }

  async downloadInventoryItems(params?: {
    search?: string;
    type?: InventoryItemType;
    category?: string;
    lowStockOnly?: boolean;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.requestBlob(`/inventory/items/export?${search.toString()}`);
  }

  async listPurchases(params?: {
    page?: number;
    pageSize?: number;
    vendorId?: string;
    status?: PurchaseStatus;
    from?: string;
    to?: string;
    sort?: PurchaseQuery['sort'];
    order?: PurchaseQuery['order'];
  }): Promise<Paginated<PublicPurchase>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/inventory/purchases${query ? `?${query}` : ''}`, 'GET');
  }

  async getPurchase(id: string): Promise<PublicPurchase> {
    return this.request(`/inventory/purchases/${id}`, 'GET');
  }

  async createPurchase(payload: CreatePurchaseInput): Promise<PublicPurchase> {
    return this.request('/inventory/purchases', 'POST', payload);
  }

  async receivePurchase(id: string): Promise<PublicPurchase> {
    return this.request(`/inventory/purchases/${id}/receive`, 'POST', {});
  }

  async cancelPurchase(id: string, reason: string): Promise<PublicPurchase> {
    return this.request(`/inventory/purchases/${id}/cancel`, 'POST', { reason });
  }

  async listInventorySales(params?: {
    page?: number;
    pageSize?: number;
    studentId?: string;
    classId?: string;
    billingType?: InventoryBillingType;
    status?: InventorySaleStatus;
    from?: string;
    to?: string;
    sort?: SaleQuery['sort'];
    order?: SaleQuery['order'];
  }): Promise<Paginated<PublicInventorySale>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/inventory/sales${query ? `?${query}` : ''}`, 'GET');
  }

  async getInventorySale(id: string): Promise<PublicInventorySale> {
    return this.request(`/inventory/sales/${id}`, 'GET');
  }

  async createInventorySale(payload: CreateSaleInput): Promise<PublicInventorySale> {
    return this.request('/inventory/sales', 'POST', payload);
  }

  async voidInventorySale(id: string, payload: VoidSaleInput): Promise<PublicInventorySale> {
    return this.request(`/inventory/sales/${id}/void`, 'POST', payload);
  }

  async downloadSaleInvoice(id: string): Promise<DownloadedFile> {
    return this.requestBlob(`/inventory/sales/${id}/invoice`);
  }

  async getInventoryValuation(): Promise<InventoryValuationReport> {
    return this.request('/inventory/reports/valuation', 'GET');
  }

  async getInventorySalesReport(params?: {
    from?: string;
    to?: string;
    classId?: string;
  }): Promise<InventorySalesReport> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/inventory/reports/sales${query ? `?${query}` : ''}`, 'GET');
  }

  async downloadInventorySalesReport(params?: {
    from?: string;
    to?: string;
    classId?: string;
    format?: 'xlsx' | 'csv';
  }): Promise<DownloadedFile> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    return this.requestBlob(`/inventory/reports/sales/export?${search.toString()}`);
  }

  // ── Syllabus (Module 9) ───────────────────────────────────────────────────

  async listSyllabi(params?: SyllabusQuery): Promise<Paginated<PublicSyllabus>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/syllabus${query ? `?${query}` : ''}`, 'GET');
  }

  async getSyllabus(id: string): Promise<PublicSyllabus> {
    return this.request(`/syllabus/${id}`, 'GET');
  }

  async createSyllabus(payload: CreateSyllabusInput): Promise<PublicSyllabus> {
    return this.request('/syllabus', 'POST', payload);
  }

  async updateSyllabus(id: string, payload: UpdateSyllabusInput): Promise<PublicSyllabus> {
    return this.request(`/syllabus/${id}`, 'PATCH', payload);
  }

  async deleteSyllabus(id: string): Promise<{ deleted: boolean }> {
    return this.request(`/syllabus/${id}`, 'DELETE');
  }

  async getSyllabusProgress(params?: SyllabusProgressQuery): Promise<ClassSubjectProgress[]> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/syllabus/progress${query ? `?${query}` : ''}`, 'GET');
  }

  async addSyllabusTopic(
    syllabusId: string,
    payload: CreateSyllabusTopicInput,
  ): Promise<PublicSyllabusTopic> {
    return this.request(`/syllabus/${syllabusId}/topics`, 'POST', payload);
  }

  async updateSyllabusTopic(
    syllabusId: string,
    topicId: string,
    payload: UpdateSyllabusTopicInput,
  ): Promise<PublicSyllabusTopic> {
    return this.request(`/syllabus/${syllabusId}/topics/${topicId}`, 'PATCH', payload);
  }

  async deleteSyllabusTopic(syllabusId: string, topicId: string): Promise<{ deleted: boolean }> {
    return this.request(`/syllabus/${syllabusId}/topics/${topicId}`, 'DELETE');
  }

  async reorderSyllabusTopics(
    syllabusId: string,
    payload: ReorderSyllabusTopicsInput,
  ): Promise<PublicSyllabusTopic[]> {
    return this.request(`/syllabus/${syllabusId}/topics/reorder`, 'POST', payload);
  }

  async setSyllabusTopicStatus(
    syllabusId: string,
    topicId: string,
    payload: SetSyllabusTopicStatusInput,
  ): Promise<PublicSyllabusTopic> {
    return this.request(`/syllabus/${syllabusId}/topics/${topicId}/status`, 'POST', payload);
  }

  async uploadSyllabusAttachment(
    syllabusId: string,
    form: FormData,
  ): Promise<PublicSyllabusAttachment> {
    return this.requestForm(`/syllabus/${syllabusId}/attachments`, 'POST', form);
  }

  async downloadSyllabusAttachment(syllabusId: string, attachmentId: string): Promise<DownloadedFile> {
    return this.requestBlob(`/syllabus/${syllabusId}/attachments/${attachmentId}/download`);
  }

  async deleteSyllabusAttachment(syllabusId: string, attachmentId: string): Promise<{ deleted: boolean }> {
    return this.request(`/syllabus/${syllabusId}/attachments/${attachmentId}`, 'DELETE');
  }

  // ── Online Tests (Module 10) ────────────────────────────────────────────

  async listOnlineQuestions(params?: OnlineQuestionQuery): Promise<Paginated<PublicOnlineQuestion>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/online-tests/questions${query ? `?${query}` : ''}`, 'GET');
  }

  async getOnlineQuestion(id: string): Promise<PublicOnlineQuestion> {
    return this.request(`/online-tests/questions/${id}`, 'GET');
  }

  async createOnlineQuestion(payload: CreateOnlineQuestionInput): Promise<PublicOnlineQuestion> {
    return this.request('/online-tests/questions', 'POST', payload);
  }

  async updateOnlineQuestion(id: string, payload: UpdateOnlineQuestionInput): Promise<PublicOnlineQuestion> {
    return this.request(`/online-tests/questions/${id}`, 'PATCH', payload);
  }

  async deleteOnlineQuestion(id: string): Promise<{ deleted: boolean }> {
    return this.request(`/online-tests/questions/${id}`, 'DELETE');
  }

  async listOnlineTests(params?: OnlineTestQuery): Promise<Paginated<PublicOnlineTest>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/online-tests/tests${query ? `?${query}` : ''}`, 'GET');
  }

  async getOnlineTest(id: string): Promise<PublicOnlineTest> {
    return this.request(`/online-tests/tests/${id}`, 'GET');
  }

  async createOnlineTest(payload: CreateOnlineTestInput): Promise<PublicOnlineTest> {
    return this.request('/online-tests/tests', 'POST', payload);
  }

  async updateOnlineTest(id: string, payload: UpdateOnlineTestInput): Promise<PublicOnlineTest> {
    return this.request(`/online-tests/tests/${id}`, 'PATCH', payload);
  }

  async setOnlineTestQuestions(id: string, payload: SetOnlineTestQuestionsInput): Promise<PublicOnlineTest> {
    return this.request(`/online-tests/tests/${id}/questions`, 'POST', payload);
  }

  async publishOnlineTest(id: string): Promise<PublicOnlineTest> {
    return this.request(`/online-tests/tests/${id}/publish`, 'POST', {});
  }

  async closeOnlineTest(id: string): Promise<PublicOnlineTest> {
    return this.request(`/online-tests/tests/${id}/close`, 'POST', {});
  }

  async deleteOnlineTest(id: string): Promise<{ deleted: boolean }> {
    return this.request(`/online-tests/tests/${id}`, 'DELETE');
  }

  async startOnlineTestAttempt(testId: string): Promise<PublicAttemptTake> {
    return this.request(`/online-tests/tests/${testId}/start`, 'POST', {});
  }

  async listOnlineTestAttempts(params?: OnlineTestAttemptQuery): Promise<Paginated<PublicOnlineTestAttemptSummary>> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/online-tests/attempts${query ? `?${query}` : ''}`, 'GET');
  }

  async getOnlineTestAttempt(id: string): Promise<PublicOnlineTestAttempt> {
    return this.request(`/online-tests/attempts/${id}`, 'GET');
  }

  async getOnlineTestTake(attemptId: string): Promise<PublicAttemptTake> {
    return this.request(`/online-tests/attempts/${attemptId}/take`, 'GET');
  }

  async saveOnlineTestAnswer(
    attemptId: string,
    payload: SaveTestAnswerInput,
  ): Promise<{ questionId: string; answer: unknown }> {
    return this.request(`/online-tests/attempts/${attemptId}/answers`, 'POST', payload);
  }

  async submitOnlineTestAttempt(attemptId: string): Promise<PublicOnlineTestAttempt> {
    return this.request(`/online-tests/attempts/${attemptId}/submit`, 'POST', {});
  }

  async markOnlineTestAnswer(
    attemptId: string,
    questionId: string,
    payload: MarkTestAnswerInput,
  ): Promise<PublicOnlineTestAttempt> {
    return this.request(`/online-tests/attempts/${attemptId}/answers/${questionId}/mark`, 'POST', payload);
  }

  async getOnlineTestClassReport(testId: string): Promise<TestClassReport> {
    return this.request(`/online-tests/reports/class/${testId}`, 'GET');
  }

  async getOnlineTestQuestionReport(testId: string): Promise<TestQuestionReport> {
    return this.request(`/online-tests/reports/question/${testId}`, 'GET');
  }

  async getOnlineTestStudentReport(studentId: string): Promise<StudentTestSummary> {
    return this.request(`/online-tests/reports/student/${studentId}`, 'GET');
  }

  async getOnlineTestSubjectReport(params: SubjectTestReportQuery): Promise<SubjectTestReport> {
    const search = new URLSearchParams();
    for (const [key, value] of Object.entries(params ?? {})) {
      if (value !== undefined && value !== '') search.set(key, String(value));
    }
    const query = search.toString();
    return this.request(`/online-tests/reports/subject${query ? `?${query}` : ''}`, 'GET');
  }

  // ── Dashboard (Module 11) ───────────────────────────────────────────────

  async getDashboardSummary(params?: { days?: number }): Promise<DashboardSummary> {
    const query = params?.days ? `?days=${params.days}` : '';
    return this.request(`/dashboard/summary${query}`, 'GET');
  }

  async getIncomeVsExpensesChart(year?: number): Promise<IncomeVsExpensesChart> {
    const query = year ? `?year=${year}` : '';
    return this.request(`/dashboard/charts/income-vs-expenses${query}`, 'GET');
  }
}


/** Result of a bulk mark save: counts plus per-row errors. */
export interface BulkMarkResult {
  created: number;
  updated: number;
  errors: { enrollmentId: string; message: string }[];
}

export const api = new ApiClient();
