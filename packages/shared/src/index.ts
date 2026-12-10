/**
 * @sms/shared — types and Zod schemas used by both the API and the web app.
 * The API validates with class-validator DTOs that mirror these schemas;
 * the web app validates forms with the same Zod schemas, so a rule can
 * never drift between client and server.
 */
import { z } from 'zod';

export const ROLES = [
  'SUPER_ADMIN',
  'ADMIN',
  'ACCOUNTANT',
  'TEACHER',
  'STUDENT',
  'PARENT',
] as const;

export type Role = (typeof ROLES)[number];

export const ROLE_LABELS: Record<Role, string> = {
  SUPER_ADMIN: 'Super Admin',
  ADMIN: 'Principal / Admin',
  ACCOUNTANT: 'Accountant',
  TEACHER: 'Teacher',
  STUDENT: 'Student',
  PARENT: 'Parent',
};

/** Roles allowed to manage user accounts (architecture permission matrix). */
export const USER_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN'];

/**
 * Password policy (architecture §15): minimum 10 characters, with upper,
 * lower, digit and special character. Breached-password screening is done
 * at set/reset time in production via the Have I Been Pwned k-anonymity
 * API; in this module the policy check is enforced and the breach check
 * is a documented follow-up for the deployment checklist.
 */
export const PASSWORD_MIN_LENGTH = 10;

export const passwordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .regex(/[a-z]/, 'Password must contain a lowercase letter')
  .regex(/[A-Z]/, 'Password must contain an uppercase letter')
  .regex(/[0-9]/, 'Password must contain a number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain a special character');

export const emailSchema = z.string().email('Enter a valid email address');

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Password is required'),
  /** Phase 10 — "Remember me": checked (default) keeps a persistent
      refresh cookie (30 days); unchecked keeps a browser-session cookie
      that dies when the browser closes. */
  rememberMe: z.boolean().optional(),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z
  .object({
    token: z.string().min(1, 'Reset token is required'),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.password === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: passwordSchema,
    confirmPassword: z.string(),
  })
  .refine((v) => v.newPassword === v.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

export const createUserSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
  role: z.enum(ROLES),
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: z.string().trim().min(1, 'Last name is required').max(100),
  phone: z.string().trim().max(30).optional(),
});
export type CreateUserInput = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    // Phase 4 — email is editable from the Users page.
    email: emailSchema.optional(),
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().min(1).max(100).optional(),
    phone: z.string().trim().max(30).optional().nullable(),
    role: z.enum(ROLES).optional(),
    isActive: z.boolean().optional(),
    password: passwordSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No changes supplied' });
export type UpdateUserInput = z.infer<typeof updateUserSchema>;

export const userQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  isActive: z.coerce.boolean().optional(),
  sort: z.enum(['createdAt', 'email', 'firstName', 'lastName']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type UserQuery = z.infer<typeof userQuerySchema>;

// ── Students (Module 2) ────────────────────────────────────────────────────

export const GENDERS = ['MALE', 'FEMALE', 'OTHER'] as const;
export type Gender = (typeof GENDERS)[number];

export const BLOOD_GROUPS = ['A_POS', 'A_NEG', 'B_POS', 'B_NEG', 'AB_POS', 'AB_NEG', 'O_POS', 'O_NEG'] as const;
export type BloodGroup = (typeof BLOOD_GROUPS)[number];

export const STUDENT_STATUSES = ['ACTIVE', 'LEFT', 'GRADUATED', 'SUSPENDED'] as const;
export type StudentStatus = (typeof STUDENT_STATUSES)[number];

export const GUARDIAN_RELATIONSHIPS = ['FATHER', 'MOTHER', 'GUARDIAN', 'SIBLING', 'OTHER'] as const;
export type GuardianRelationship = (typeof GUARDIAN_RELATIONSHIPS)[number];

export const DOCUMENT_TYPES = ['BIRTH_CERT', 'TRANSFER_CERT', 'PHOTO', 'REPORT_CARD', 'OTHER'] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];

export const GENDER_LABELS: Record<Gender, string> = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other' };
export const BLOOD_GROUP_LABELS: Record<BloodGroup, string> = {
  A_POS: 'A+',
  A_NEG: 'A−',
  B_POS: 'B+',
  B_NEG: 'B−',
  AB_POS: 'AB+',
  AB_NEG: 'AB−',
  O_POS: 'O+',
  O_NEG: 'O−',
};
export const STUDENT_STATUS_LABELS: Record<StudentStatus, string> = {
  ACTIVE: 'Active',
  LEFT: 'Left',
  GRADUATED: 'Graduated',
  SUSPENDED: 'Suspended',
};
export const GUARDIAN_RELATIONSHIP_LABELS: Record<GuardianRelationship, string> = {
  FATHER: 'Father',
  MOTHER: 'Mother',
  GUARDIAN: 'Guardian',
  SIBLING: 'Sibling',
  OTHER: 'Other',
};
export const DOCUMENT_TYPE_LABELS: Record<DocumentType, string> = {
  BIRTH_CERT: 'Birth certificate',
  TRANSFER_CERT: 'Transfer certificate',
  PHOTO: 'Photo',
  REPORT_CARD: 'Report card',
  OTHER: 'Other',
};

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be YYYY-MM-DD');

export const guardianInputSchema = z.object({
  name: z.string().trim().min(1, 'Guardian name is required').max(100),
  relationship: z.enum(GUARDIAN_RELATIONSHIPS),
  phone: z.string().trim().max(30).optional(),
  email: emailSchema.optional(),
  /** Father/mother ID card (CNIC, e.g. 12345-1234567-0). Phase 7. */
  cnic: z.string().trim().max(20).optional(),
  /** WhatsApp number for wa.me links; falls back to `phone` when empty. Phase 7. */
  whatsapp: z.string().trim().max(30).optional(),
  occupation: z.string().trim().max(100).optional(),
  address: z.string().trim().max(500).optional(),
  isPrimary: z.boolean().default(false).optional(),
  canPickup: z.boolean().default(true).optional(),
  /** Create a PARENT login for this guardian (admin sets the temp password). */
  createLogin: z.boolean().default(false).optional(),
});
export type GuardianInput = z.infer<typeof guardianInputSchema>;

export const enrollmentInputSchema = z.object({
  academicYearId: z.string().uuid('Academic year is required').optional(),
  classId: z.string().uuid('Class is required'),
  sectionId: z.string().uuid('Section is required'),
  rollNo: z.number().int().min(1).max(999).optional(),
});
export type EnrollmentInput = z.infer<typeof enrollmentInputSchema>;

export const createStudentSchema = z.object({
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: z.string().trim().min(1, 'Last name is required').max(100),
  dateOfBirth: isoDate,
  gender: z.enum(GENDERS),
  bloodGroup: z.enum(BLOOD_GROUPS).optional(),
  email: emailSchema.optional(),
  phone: z.string().trim().max(30).optional(),
  address: z.string().trim().max(500).optional(),
  /** Phase 7 — admission form fields (all optional). */
  religion: z.string().trim().max(100).optional(),
  placeOfBirth: z.string().trim().max(200).optional(),
  previousSchool: z.string().trim().max(200).optional(),
  transportRoute: z.string().trim().max(200).optional(),
  remarks: z.string().trim().max(1000).optional(),
  /** If omitted, the next sequential number for the year is generated. */
  admissionNo: z
    .string()
    .trim()
    .max(30)
    .regex(/^[A-Za-z0-9-]+$/, 'Admission number may only contain letters, digits and dashes')
    .optional(),
  admissionDate: isoDate.optional(),
  enrollment: enrollmentInputSchema,
  guardians: z.array(guardianInputSchema).max(4).optional(),
});
export type CreateStudentInput = z.infer<typeof createStudentSchema>;

export const updateStudentSchema = z
  .object({
    firstName: z.string().trim().min(1).max(100).optional(),
    lastName: z.string().trim().min(1).max(100).optional(),
    dateOfBirth: isoDate.optional(),
    gender: z.enum(GENDERS).optional(),
    bloodGroup: z.enum(BLOOD_GROUPS).optional().nullable(),
    email: emailSchema.optional().nullable(),
    phone: z.string().trim().max(30).optional().nullable(),
    address: z.string().trim().max(500).optional().nullable(),
    religion: z.string().trim().max(100).optional().nullable(),
    placeOfBirth: z.string().trim().max(200).optional().nullable(),
    previousSchool: z.string().trim().max(200).optional().nullable(),
    transportRoute: z.string().trim().max(200).optional().nullable(),
    remarks: z.string().trim().max(1000).optional().nullable(),
    admissionDate: isoDate.optional(),
    status: z.enum(STUDENT_STATUSES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No changes supplied' });
export type UpdateStudentInput = z.infer<typeof updateStudentSchema>;

export const studentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  status: z.enum(STUDENT_STATUSES).optional(),
  gender: z.enum(GENDERS).optional(),
  academicYearId: z.string().uuid().optional(),
  sort: z.enum(['firstName', 'lastName', 'admissionNo', 'admissionDate', 'createdAt']).default('lastName'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type StudentQuery = z.infer<typeof studentQuerySchema>;

export const createClassSchema = z.object({
  academicYearId: z.string().uuid().optional(),
  name: z.string().trim().min(1, 'Class name is required').max(100),
  level: z.number().int().min(1).max(20),
});
export type CreateClassInput = z.infer<typeof createClassSchema>;

export const createSectionSchema = z.object({
  name: z.string().trim().min(1, 'Section name is required').max(20),
  capacity: z.number().int().min(1).max(200).default(30),
  classTeacherId: z.string().uuid().optional().nullable(),
});
export type CreateSectionInput = z.infer<typeof createSectionSchema>;

export const createSubjectSchema = z.object({
  name: z.string().trim().min(1, 'Subject name is required').max(100),
  code: z
    .string()
    .trim()
    .min(1)
    .max(20)
    .regex(/^[A-Za-z0-9-]+$/, 'Code may only contain letters, digits and dashes'),
  isCore: z.boolean().default(true).optional(),
});
export type CreateSubjectInput = z.infer<typeof createSubjectSchema>;

/** Phase 4 — subjects could be created and deleted but never edited. */
export const updateSubjectSchema = createSubjectSchema.partial();
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;

export const assignSubjectSchema = z.object({
  subjectId: z.string().uuid('Subject is required'),
  teacherId: z.string().uuid().optional().nullable(),
  maxMarks: z.number().int().min(1).max(1000).default(100).optional(),
  passMarks: z.number().int().min(0).max(1000).default(40).optional(),
});
export type AssignSubjectInput = z.infer<typeof assignSubjectSchema>;

/** Public shape of a student returned by the API. */
export interface PublicStudent {
  id: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  dateOfBirth: string;
  gender: Gender;
  bloodGroup: BloodGroup | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  /** Phase 7 — admission form fields. */
  religion: string | null;
  placeOfBirth: string | null;
  previousSchool: string | null;
  transportRoute: string | null;
  remarks: string | null;
  admissionDate: string;
  status: StudentStatus;
  /** True when a profile photo has been uploaded (Student.photoFileId). */
  hasPhoto: boolean;
  currentEnrollment: {
    id: string;
    academicYearId: string;
    academicYearName: string;
    classId: string;
    className: string;
    sectionId: string;
    sectionName: string;
    rollNo: number | null;
    status: string;
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicGuardian {
  id: string;
  name: string;
  relationship: GuardianRelationship;
  phone: string | null;
  email: string | null;
  /** Phase 7 — ID card (CNIC) and WhatsApp number. */
  cnic: string | null;
  whatsapp: string | null;
  occupation: string | null;
  address: string | null;
  isPrimary: boolean;
  canPickup: boolean;
  hasLogin: boolean;
}

export interface PublicEnrollment {
  id: string;
  academicYearId: string;
  academicYearName: string;
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  rollNo: number | null;
  status: string;
}

export interface PublicStudentDocument {
  id: string;
  type: DocumentType;
  originalName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  hasFile: boolean;
  verifiedAt: string | null;
  verifiedByName: string | null;
  createdAt: string;
}

export interface PublicClass {
  id: string;
  academicYearId: string;
  academicYearName: string;
  name: string;
  level: number;
  sections: { id: string; name: string; capacity: number; classTeacherId: string | null; classTeacherName: string | null; studentCount: number }[];
  subjects: { subjectId: string; subjectName: string; subjectCode: string; teacherId: string | null; teacherName: string | null; maxMarks: number; passMarks: number }[];
  studentCount: number;
}

export interface PublicSubject {
  id: string;
  name: string;
  code: string;
  isCore: boolean;
}

/** Public shape of a user returned by the API (never includes a hash). */
export interface PublicUser {
  id: string;
  email: string;
  phone: string | null;
  role: Role;
  firstName: string;
  lastName: string;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Paginated list contract (architecture §13). */
export interface Paginated<T> {
  data: T[];
  meta: { total: number; page: number; pageSize: number };
}

/** Consistent error shape returned by the API (architecture §3). */
export interface ApiError {
  statusCode: number;
  code: string;
  message: string;
  details?: unknown;
  requestId?: string;
}

// ── Attendance (Module 3) ──────────────────────────────────────────────────

export const ATTENDANCE_STATUSES = ['PRESENT', 'ABSENT', 'LATE', 'LEAVE'] as const;export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export const ATTENDANCE_STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  LEAVE: 'Leave',
};

/** Holiday kinds (Phase 2 Step 4). */
export const HOLIDAY_TYPES = ['PUBLIC', 'SCHOOL', 'EXAM_BREAK'] as const;

export const HOLIDAY_TYPE_LABELS: Record<HolidayType, string> = {
  PUBLIC: 'Public holiday',
  SCHOOL: 'School holiday',
  EXAM_BREAK: 'Exam break',
};

/** Short codes used in the monthly report grid and export. */
export const ATTENDANCE_STATUS_CODES: Record<AttendanceStatus, string> = {  PRESENT: 'P',
  ABSENT: 'A',
  LATE: 'L',
  LEAVE: 'Lv',
};

/** A date in YYYY-MM-DD form (the API treats it as a calendar day, UTC). */
export const dateStringSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format')
  .refine((v) => {
    const d = new Date(`${v}T00:00:00.000Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
  }, 'Date is not a real calendar date');

export const attendanceEntrySchema = z.object({
  studentId: z.string().uuid('Student id must be a UUID'),
  status: z.enum(ATTENDANCE_STATUSES),
  note: z.string().trim().max(500).optional(),
});
export type AttendanceEntryInput = z.infer<typeof attendanceEntrySchema>;

export const markAttendanceSchema = z
  .object({
    classId: z.string().uuid('Class id must be a UUID'),
    sectionId: z.string().uuid('Section id must be a UUID'),
    date: dateStringSchema,
    academicYearId: z.string().uuid().optional(),
    /** Required when the payload changes any existing record. */
    reason: z.string().trim().max(500).optional(),
    entries: z.array(attendanceEntrySchema).min(1, 'At least one student is required').max(200),
  })
  .refine((v) => new Set(v.entries.map((e) => e.studentId)).size === v.entries.length, {
    message: 'Each student may appear only once',
    path: ['entries'],
  });
export type MarkAttendanceInput = z.infer<typeof markAttendanceSchema>;

export const markAllPresentSchema = z.object({
  classId: z.string().uuid('Class id must be a UUID'),
  sectionId: z.string().uuid('Section id must be a UUID'),
  date: dateStringSchema,
  academicYearId: z.string().uuid().optional(),
  reason: z.string().trim().max(500).optional(),
});
export type MarkAllPresentInput = z.infer<typeof markAllPresentSchema>;

export const correctAttendanceSchema = z
  .object({
    status: z.enum(ATTENDANCE_STATUSES).optional(),
    note: z.string().trim().max(500).optional().nullable(),
    /** Required for every correction (architecture §7: corrections need a reason). */
    reason: z.string().trim().min(1, 'A reason is required for a correction').max(500),
  })
  .refine((v) => v.status !== undefined || v.note !== undefined, {
    message: 'Nothing to change',
  });
export type CorrectAttendanceInput = z.infer<typeof correctAttendanceSchema>;

export const schoolDaySchema = z.object({
  date: dateStringSchema,
  isWorkingDay: z.boolean(),
  note: z.string().trim().max(200).optional().nullable(),
});
export type SchoolDayInput = z.infer<typeof schoolDaySchema>;

export const monthlyReportQuerySchema = z.object({
  classId: z.string().uuid('Class id must be a UUID'),
  sectionId: z.string().uuid('Section id must be a UUID'),
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
  academicYearId: z.string().uuid().optional(),
});
export type MonthlyReportQuery = z.infer<typeof monthlyReportQuerySchema>;

export const classAttendanceQuerySchema = z.object({
  classId: z.string().uuid('Class id must be a UUID'),
  sectionId: z.string().uuid('Section id must be a UUID'),
  date: dateStringSchema,
  academicYearId: z.string().uuid().optional(),
});
export type ClassAttendanceQuery = z.infer<typeof classAttendanceQuerySchema>;

export const studentAttendanceQuerySchema = z.object({
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  academicYearId: z.string().uuid().optional(),
});
export type StudentAttendanceQuery = z.infer<typeof studentAttendanceQuerySchema>;

/** One attendance record, as returned by the API. */
export interface PublicAttendanceRecord {
  id: string;
  enrollmentId: string;
  studentId: string;
  date: string;
  status: AttendanceStatus;
  note: string | null;
  markedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One roster row: the student plus their record for the requested date (if any). */
export interface ClassRosterRow {
  studentId: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  rollNo: number | null;
  recordId: string | null;
  status: AttendanceStatus | null;
  note: string | null;
  markedByName: string | null;
}

/** A class/section's attendance for one date, roster included. */
export interface ClassAttendance {
  date: string;
  classId: string;
  sectionId: string;
  academicYearId: string;
  isWorkingDay: boolean;
  workingDayNote: string | null;
  /** Holiday covering this date, if any — attendance cannot be marked on it. */
  holiday: PublicHoliday | null;
  roster: ClassRosterRow[];
}

export interface AttendanceSummary {
  present: number;
  absent: number;
  late: number;
  leave: number;
  unmarked: number;
  total: number;
  /** Working days in the range (the denominator for the percentage). */
  workingDays: number;
  /** (present + late on working days) / workingDays, 0–100, one decimal. */
  percentage: number;
}

export interface StudentAttendanceHistory {
  student: { id: string; admissionNo: string; firstName: string; lastName: string };
  from: string;
  to: string;
  summary: AttendanceSummary;
  records: PublicAttendanceRecord[];
}

export interface MonthlyReportStudent {
  studentId: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  rollNo: number | null;
  present: number;
  absent: number;
  late: number;
  leave: number;
  /** (present + late on working days) / workingDays, 0–100, one decimal. */
  percentage: number;
  /** Recorded status per date (YYYY-MM-DD) — only dates with a record appear. */
  days: Record<string, AttendanceStatus>;
}

export interface MonthlyReport {
  year: number;
  month: number;
  classId: string;
  sectionId: string;
  academicYearId: string;
  /** Working-day dates (YYYY-MM-DD) in the month. */
  workingDays: string[];
  students: MonthlyReportStudent[];
}

export interface TodaySummaryClass {
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
  unmarked: number;
  total: number;
}

export interface TodaySummary {
  date: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
  unmarked: number;
  total: number;
  byClass: TodaySummaryClass[];
}

export interface PublicSchoolDay {
  date: string;
  academicYearId: string;
  isWorkingDay: boolean;
  note: string | null;
}

/** A holiday (Phase 2 Step 4): a named date range in an academic year. */
export type HolidayType = 'PUBLIC' | 'SCHOOL' | 'EXAM_BREAK';

export interface PublicHoliday {
  id: string;
  academicYearId: string;
  academicYearName: string;
  name: string;
  type: HolidayType;
  startDate: string;
  endDate: string;
  createdAt: string;
  updatedAt: string;
}

/** Result of a bulk mark / mark-all-present call. */
export interface MarkAttendanceResult {
  date: string;
  classId: string;
  sectionId: string;
  academicYearId: string;
  isWorkingDay: boolean;
  created: number;
  updated: number;
  unchanged: number;
}

// ── Fees (Module 4) ────────────────────────────────────────────────────────

export const BILLING_CYCLES = ['MONTHLY', 'TERM', 'ANNUAL'] as const;
export type BillingCycle = (typeof BILLING_CYCLES)[number];

export const DISCOUNT_TYPES = ['PERCENT', 'FIXED'] as const;
export type DiscountType = (typeof DISCOUNT_TYPES)[number];

export const LATE_FINE_TYPES = ['PERCENT', 'FIXED', 'PER_DAY'] as const;
export type LateFineType = (typeof LATE_FINE_TYPES)[number];

export const INVOICE_STATUSES = ['DRAFT', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'OVERDUE', 'VOID'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const INVOICE_ITEM_SOURCE_TYPES = ['FEE', 'FINE', 'INVENTORY', 'DISCOUNT'] as const;
export type InvoiceItemSourceType = (typeof INVOICE_ITEM_SOURCE_TYPES)[number];

export const PAYMENT_METHODS = ['CASH', 'CARD', 'BANK', 'ONLINE'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const PAYMENT_STATUSES = ['POSTED', 'VOID'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const BILLING_CYCLE_LABELS: Record<BillingCycle, string> = {
  MONTHLY: 'Monthly',
  TERM: 'Per term',
  ANNUAL: 'Annual',
};
export const DISCOUNT_TYPE_LABELS: Record<DiscountType, string> = {
  PERCENT: 'Percentage',
  FIXED: 'Fixed amount',
};
export const LATE_FINE_TYPE_LABELS: Record<LateFineType, string> = {
  PERCENT: '% of invoice',
  FIXED: 'Fixed amount',
  PER_DAY: 'Per day overdue',
};
export const INVOICE_STATUS_LABELS: Record<InvoiceStatus, string> = {
  DRAFT: 'Draft',
  ISSUED: 'Issued',
  PARTIALLY_PAID: 'Partially paid',
  PAID: 'Paid',
  OVERDUE: 'Overdue',
  VOID: 'Void',
};
export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  CASH: 'Cash',
  CARD: 'Card',
  BANK: 'Bank transfer',
  ONLINE: 'Online',
};

/** Roles that manage fee structures, discounts, fines, invoicing and payments. */
export const FEE_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'];

/**
 * WhatsApp deep links (Phase 7) — the honest lightweight alternative to a
 * WhatsApp Business API integration (there is none): a wa.me link opens
 * the parent's WhatsApp with a prefilled message. Numbers are normalised
 * to international digits: Pakistani mobiles written as 03XX… become
 * 92…, a leading + is dropped, and spaces/dashes are stripped. Returns
 * null when no usable number is given, so callers can hide the button
 * instead of linking nowhere.
 */
export function normalizeWaNumber(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.startsWith('00')) return digits.slice(2) || null;
  if (digits.startsWith('92') && digits.length >= 11) return digits;
  if (digits.startsWith('0') && digits.length === 11) return `92${digits.slice(1)}`;
  if (digits.length >= 7) return digits;
  return null;
}

/** Build a wa.me link with a prefilled message, or null when no number. */
export function buildWaLink(phone: string | null | undefined, message: string): string | null {
  const digits = normalizeWaNumber(phone);
  if (!digits) return null;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** Prefilled fee message for a guardian: month, net payable, outstanding. */
export function feeWhatsAppMessage(args: {
  schoolName: string;
  studentName: string;
  admissionNo: string;
  periodLabel: string;
  netPayableMinor: number;
  outstandingMinor: number;
  currency: string;
}): string {
  const { schoolName, studentName, admissionNo, periodLabel, netPayableMinor, outstandingMinor, currency } = args;
  return [
    `Assalam-o-Alaikum, this is ${schoolName}.`,
    `Fee details for ${studentName} (${admissionNo}), month ${periodLabel}:`,
    `Net payable: ${formatMoney(netPayableMinor, currency)}.`,
    outstandingMinor > 0
      ? `Total outstanding: ${formatMoney(outstandingMinor, currency)}.`
      : 'No outstanding balance.',
    'Please pay at the school office or via bank transfer. Thank you.',
  ].join('\n');
}

/** Prefilled student-report summary for a guardian (Phase 8). */
export function reportWhatsAppMessage(args: {
  schoolName: string;
  studentName: string;
  admissionNo: string;
  className: string;
  sectionName: string;
  attendancePercent: number | null;
  outstandingMinor: number;
  currency: string;
}): string {
  const { schoolName, studentName, admissionNo, className, sectionName, attendancePercent, outstandingMinor, currency } = args;
  const lines = [
    `Assalam-o-Alaikum, this is ${schoolName}.`,
    `Student report for ${studentName} (${admissionNo}), ${className} ${sectionName}:`,
  ];
  if (attendancePercent !== null) lines.push(`Attendance: ${attendancePercent}%.`);
  lines.push(
    outstandingMinor > 0
      ? `Total outstanding fee: ${formatMoney(outstandingMinor, currency)}.`
      : 'No outstanding fee.',
  );
  lines.push('Please contact the school office for details. Thank you.');
  return lines.join('\n');
}

/** Prefilled fee-reminder message for a defaulter's guardian (Phase 8). */
export function feeReminderWhatsAppMessage(args: {
  schoolName: string;
  studentName: string;
  admissionNo: string;
  overdueMinor: number;
  daysOverdue: number;
  currency: string;
}): string {
  const { schoolName, studentName, admissionNo, overdueMinor, daysOverdue, currency } = args;
  return [
    `Assalam-o-Alaikum, this is ${schoolName}.`,
    `Fee reminder for ${studentName} (${admissionNo}):`,
    `Overdue fee: ${formatMoney(overdueMinor, currency)} (${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue).`,
    'Please pay at the school office or via bank transfer. Thank you.',
  ].join('\n');
}

/** Prefilled admission message for a guardian after a new admission. */
export function admissionWhatsAppMessage(args: {
  schoolName: string;
  studentName: string;
  admissionNo: string;
  className: string;
  sectionName: string;
  monthlyFeeMinor: number;
  currency: string;
}): string {
  const { schoolName, studentName, admissionNo, className, sectionName, monthlyFeeMinor, currency } = args;
  const lines = [
    `Assalam-o-Alaikum, this is ${schoolName}.`,
    `${studentName} has been admitted (Admission No: ${admissionNo}) in ${className} ${sectionName}.`,
  ];
  if (monthlyFeeMinor > 0) {
    lines.push(`Monthly fee: ${formatMoney(monthlyFeeMinor, currency)}.`);
  }
  lines.push('Welcome to the school!');
  return lines.join('\n');
}

/**
 * Format an integer-minor amount in the configured currency.
 * Minor units are hundredths of the currency (true for USD, EUR, GBP, SAR,
 * PKR, …). Zero-decimal currencies (e.g. JPY) are not yet supported.
 *
 * The locale follows the currency so the symbol and grouping match what
 * the school actually uses: PKR amounts read "Rs 12,500.00" (en-PK),
 * USD amounts read "$125.00" (en-US). Unknown currencies fall back to
 * en-US — the currency code itself still comes from Settings, never from
 * a hard-coded symbol.
 */
const LOCALE_BY_CURRENCY: Readonly<Record<string, string>> = {
  PKR: 'en-PK',
  USD: 'en-US',
  GBP: 'en-GB',
  EUR: 'de-DE',
  SAR: 'en-SA',
  AED: 'en-AE',
  INR: 'en-IN',
};

export function formatMoney(minor: number, currency: string): string {
  const locale = LOCALE_BY_CURRENCY[currency.toUpperCase()] ?? 'en-US';
  // Always two fraction digits: Node's ICU data renders PKR with zero
  // fraction digits by default ("Rs 126" for Rs 125.50), which would
  // silently round every displayed amount. Minor units are hundredths.
  return new Intl.NumberFormat(locale, {
    style: 'currency',
    currency,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(minor / 100);
}

/** Billing period label "YYYY-MM" for a date. */
export function periodLabelFor(date: Date): string {
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
}

const periodLabelSchema = z
  .string()
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Period must be YYYY-MM');

export const feeComponentInputSchema = z.object({
  name: z.string().trim().min(1, 'Component name is required').max(100),
  amountMinor: z.number().int().min(0, 'Amount cannot be negative').max(100_000_000),
  isOptional: z.boolean().default(false).optional(),
  sortOrder: z.number().int().min(0).max(100).default(0).optional(),
});
export type FeeComponentInput = z.infer<typeof feeComponentInputSchema>;

export const createFeeStructureSchema = z.object({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid('Class is required'),
  name: z.string().trim().min(1, 'Structure name is required').max(100),
  billingCycle: z.enum(BILLING_CYCLES).default('MONTHLY').optional(),
  components: z.array(feeComponentInputSchema).min(1, 'At least one fee component is required').max(20),
});
export type CreateFeeStructureInput = z.infer<typeof createFeeStructureSchema>;

export const updateFeeStructureSchema = z
  .object({
    name: z.string().trim().min(1).max(100).optional(),
    billingCycle: z.enum(BILLING_CYCLES).optional(),
    /** Replaces the whole component set (issued invoices keep their copied lines). */
    components: z.array(feeComponentInputSchema).min(1).max(20).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No changes supplied' });
export type UpdateFeeStructureInput = z.infer<typeof updateFeeStructureSchema>;

export const createDiscountSchema = z
  .object({
    studentId: z.string().uuid('Student is required'),
    type: z.enum(DISCOUNT_TYPES),
    value: z.number().int().min(1, 'Value must be at least 1'),
    reason: z.string().trim().min(1, 'Reason is required').max(200),
    validFrom: isoDate,
    validTo: isoDate,
  })
  .refine((v) => v.type !== 'PERCENT' || v.value <= 100, {
    message: 'Percentage discount cannot exceed 100',
    path: ['value'],
  })
  .refine((v) => v.validFrom <= v.validTo, {
    message: 'Valid from must be on or before valid to',
    path: ['validTo'],
  });
export type CreateDiscountInput = z.infer<typeof createDiscountSchema>;

export const updateDiscountSchema = z
  .object({
    type: z.enum(DISCOUNT_TYPES).optional(),
    value: z.number().int().min(1).optional(),
    reason: z.string().trim().min(1).max(200).optional(),
    validFrom: isoDate.optional(),
    validTo: isoDate.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No changes supplied' });
export type UpdateDiscountInput = z.infer<typeof updateDiscountSchema>;

export const createLateFineRuleSchema = z
  .object({
    type: z.enum(LATE_FINE_TYPES),
    value: z.number().int().min(1, 'Value must be at least 1'),
    graceDays: z.number().int().min(0).max(365).default(0).optional(),
    maxMinor: z.number().int().min(1).nullable().optional(),
    isActive: z.boolean().default(false).optional(),
  })
  .refine((v) => v.type !== 'PERCENT' || v.value <= 100, {
    message: 'Percentage fine cannot exceed 100',
    path: ['value'],
  });
export type CreateLateFineRuleInput = z.infer<typeof createLateFineRuleSchema>;

export const updateLateFineRuleSchema = z
  .object({
    /** PERCENT values are capped at 100 in the service (merged type). */
    value: z.number().int().min(1).optional(),
    graceDays: z.number().int().min(0).max(365).optional(),
    maxMinor: z.number().int().min(1).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'No changes supplied' });
export type UpdateLateFineRuleInput = z.infer<typeof updateLateFineRuleSchema>;

export const generateInvoicesSchema = z.object({
  academicYearId: z.string().uuid().optional(),
  /** Generate for one class only; omit for the whole school. */
  classId: z.string().uuid().optional(),
  /** Phase 7 — generate for one student only (their enrolment's class). */
  studentId: z.string().uuid().optional(),
  period: periodLabelSchema,
  /** Issue date (YYYY-MM-DD, never in the future). Defaults to today. */
  issueDate: isoDate.optional(),
});
export type GenerateInvoicesInput = z.infer<typeof generateInvoicesSchema>;

export const recordPaymentSchema = z.object({
  invoiceId: z.string().uuid('Invoice is required'),
  amountMinor: z.number().int().min(1, 'Amount must be at least 1'),
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().trim().max(100).optional(),
  /** When the money was received (ISO date-time). Defaults to now. */
  paidAt: z.string().datetime({ offset: true }).optional(),
});
export type RecordPaymentInput = z.infer<typeof recordPaymentSchema>;

export const addInvoiceItemSchema = z.object({
  description: z.string().trim().min(1, 'Description is required').max(200),
  amountMinor: z.number().int().min(1, 'Amount must be at least 1'),
  sourceType: z.enum(['FEE', 'INVENTORY']),
  sourceId: z.string().uuid().optional(),
});
export type AddInvoiceItemInput = z.infer<typeof addInvoiceItemSchema>;

export const voidInvoiceSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required to void an invoice').max(500),
});
export type VoidInvoiceInput = z.infer<typeof voidInvoiceSchema>;

export const voidPaymentSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required to void a payment').max(500),
});
export type VoidPaymentInput = z.infer<typeof voidPaymentSchema>;

export const applyLateFinesSchema = z.object({
  academicYearId: z.string().uuid().optional(),
  /** Fines are computed as of this date (YYYY-MM-DD). Defaults to today. */
  asOfDate: isoDate.optional(),
});
export type ApplyLateFinesInput = z.infer<typeof applyLateFinesSchema>;

export const invoiceQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  classId: z.string().uuid().optional(),
  sectionId: z.string().uuid().optional(),
  studentId: z.string().uuid().optional(),
  period: periodLabelSchema.optional(),
  status: z.enum(INVOICE_STATUSES).optional(),
  academicYearId: z.string().uuid().optional(),
  sort: z.enum(['issueDate', 'dueDate', 'totalMinor', 'invoiceNo']).default('issueDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type InvoiceQuery = z.infer<typeof invoiceQuerySchema>;

export const paymentQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  invoiceId: z.string().uuid().optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
  academicYearId: z.string().uuid().optional(),
});
export type PaymentQuery = z.infer<typeof paymentQuerySchema>;

export const defaulterQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  classId: z.string().uuid().optional(),
  academicYearId: z.string().uuid().optional(),
  sort: z.enum(['amount', 'daysOverdue']).default('amount'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type DefaulterQuery = z.infer<typeof defaulterQuerySchema>;

export const collectionReportQuerySchema = z.object({
  academicYearId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  from: isoDate.optional(),
  to: isoDate.optional(),
});
export type CollectionReportQuery = z.infer<typeof collectionReportQuerySchema>;

/** One fee component of a structure. */
export interface PublicFeeComponent {
  id: string;
  name: string;
  amountMinor: number;
  isOptional: boolean;
  sortOrder: number;
}

/** A fee structure with its components. */
export interface PublicFeeStructure {
  id: string;
  academicYearId: string;
  academicYearName: string;
  classId: string;
  className: string;
  name: string;
  billingCycle: BillingCycle;
  components: PublicFeeComponent[];
  invoiceCount: number;
  createdAt: string;
  updatedAt: string;
}

/** A discount / scholarship for one student. */
export interface PublicDiscount {
  id: string;
  studentId: string;
  studentName: string;
  admissionNo: string;
  type: DiscountType;
  value: number;
  reason: string;
  validFrom: string;
  validTo: string;
  approvedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** A late-fine rule; at most one is active at a time. */
export interface PublicLateFineRule {
  id: string;
  type: LateFineType;
  value: number;
  graceDays: number;
  maxMinor: number | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One line of an invoice. */
export interface PublicInvoiceItem {
  id: string;
  description: string;
  amountMinor: number;
  sourceType: InvoiceItemSourceType;
  sourceId: string | null;
}

/** A payment, with its receipt (if one was issued). */
export interface PublicPayment {
  id: string;
  invoiceId: string;
  invoiceNo: string;
  amountMinor: number;
  method: PaymentMethod;
  reference: string | null;
  paidAt: string;
  receivedByName: string | null;
  status: PaymentStatus;
  voidReason: string | null;
  receipt: { id: string; receiptNo: string } | null;
  createdAt: string;
}

/**
 * An invoice as returned by the API. `status` is the payment-driven state
 * with OVERDUE derived at read time (past due date, outstanding balance);
 * `paidMinor` and `outstandingMinor` are always derived, never stored.
 */
export interface PublicInvoice {
  id: string;
  invoiceNo: string;
  periodLabel: string;
  issueDate: string;
  dueDate: string;
  status: InvoiceStatus;
  totalMinor: number;
  currency: string;
  student: { id: string; admissionNo: string; firstName: string; lastName: string };
  className: string;
  sectionName: string;
  feeStructureName: string;
  paidMinor: number;
  outstandingMinor: number;
  /** Whole days past the due date (0 when not overdue). */
  daysOverdue: number;
  items: PublicInvoiceItem[];
  payments: PublicPayment[];
  voidReason: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Result of a monthly invoice-generation run. */
export interface GenerateInvoicesResult {
  academicYearId: string;
  periodLabel: string;
  generated: number;
  skippedExisting: number;
  classesWithoutStructure: { classId: string; className: string }[];
  invoiceIds: string[];
}

/** Result of applying late fines to overdue invoices. */
export interface ApplyLateFinesResult {
  asOfDate: string;
  processed: number;
  fined: number;
  totalFineMinor: number;
}

/** One row of the defaulter list. */
export interface DefaulterRow {
  studentId: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  className: string;
  sectionName: string;
  invoiceCount: number;
  totalOutstandingMinor: number;
  overdueMinor: number;
  daysOverdue: number;
  /** Phase 8 — primary guardian's WhatsApp (falls back to phone), for fee reminders. Null when no number is on file. */
  guardianWhatsapp: string | null;
}

/** Collection report: totals plus breakdowns by class, method and month. */
export interface CollectionReport {
  from: string | null;
  to: string | null;
  academicYearId: string;
  totals: {
    collectedMinor: number;
    outstandingMinor: number;
    overdueMinor: number;
    invoiceCount: number;
    paidInvoiceCount: number;
    defaulterCount: number;
  };
  byClass: {
    classId: string;
    className: string;
    collectedMinor: number;
    outstandingMinor: number;
    overdueMinor: number;
    invoiceCount: number;
  }[];
  byMethod: { method: PaymentMethod; collectedMinor: number; paymentCount: number }[];
  byMonth: { month: string; collectedMinor: number; paymentCount: number }[];
}

/** A receipt for one payment. */
export interface PublicReceipt {
  id: string;
  receiptNo: string;
  paymentId: string;
  invoiceNo: string;
  issuedAt: string;
  hasPdf: boolean;
}

// ── Results & Promotion (Module 5) ─────────────────────────────────────────

export const EXAM_TYPES = ['CLASS_TEST', 'MIDTERM', 'FINAL', 'MOCK'] as const;
export type ExamType = (typeof EXAM_TYPES)[number];

export const EXAM_STATUSES = ['DRAFT', 'OPEN', 'LOCKED', 'PUBLISHED'] as const;
export type ExamStatus = (typeof EXAM_STATUSES)[number];

/** Phase 9 — Exam Date Sheet status. */
export const DATE_SHEET_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type DateSheetStatus = (typeof DATE_SHEET_STATUSES)[number];

export const RESULT_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type ResultStatus = (typeof RESULT_STATUSES)[number];

export const PROMOTION_RUN_STATUSES = ['PREVIEW', 'CONFIRMED', 'CANCELLED'] as const;
export type PromotionRunStatus = (typeof PROMOTION_RUN_STATUSES)[number];

export const PROMOTION_OUTCOMES = ['PROMOTE', 'REPEAT', 'MANUAL'] as const;
export type PromotionOutcome = (typeof PROMOTION_OUTCOMES)[number];

export const EXAM_TYPE_LABELS: Record<ExamType, string> = {
  CLASS_TEST: 'Class test',
  MIDTERM: 'Mid-term',
  FINAL: 'Final',
  MOCK: 'Mock',
};

export const EXAM_STATUS_LABELS: Record<ExamStatus, string> = {
  DRAFT: 'Draft',
  OPEN: 'Open — marks can be entered',
  LOCKED: 'Locked',
  PUBLISHED: 'Published',
};

export const PROMOTION_OUTCOME_LABELS: Record<PromotionOutcome, string> = {
  PROMOTE: 'Promote',
  REPEAT: 'Repeat',
  MANUAL: 'Manual override',
};

export const RESULT_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN'];
export const MARKERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'];
export const RESULT_READERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'];

/** One band of the configured grading scale. */
export interface GradeBandInput {
  minPercent: number;
  maxPercent: number;
  grade: string;
  point: number;
}

/**
 * Grade for a percent from the configured scale's bands. Bands are
 * inclusive on both ends (the seed bands meet at .99 boundaries, so a
 * percent can only match one). Returns null when no band covers it.
 */
export function gradeForPercent(percent: number, bands: GradeBandInput[]): GradeBandInput | null {
  const sorted = [...bands].sort((a, b) => b.minPercent - a.minPercent);
  return sorted.find((b) => percent >= b.minPercent && percent <= b.maxPercent) ?? null;
}

export const createExamSchema = z.object({
  academicYearId: z.string().uuid('Choose an academic year'),
  termId: z.string().uuid('Choose a term').optional().nullable(),
  name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120),
  type: z.enum(EXAM_TYPES),
  startDate: dateStringSchema,
  endDate: dateStringSchema,
});
export type CreateExamInput = z.infer<typeof createExamSchema>;

export const updateExamSchema = z
  .object({
    name: z.string().trim().min(2, 'Name must be at least 2 characters').max(120).optional(),
    termId: z.string().uuid('Choose a term').optional().nullable(),
    type: z.enum(EXAM_TYPES).optional(),
    startDate: dateStringSchema.optional(),
    endDate: dateStringSchema.optional(),
  })
  .refine((v) => Object.keys(v).length > 0, { message: 'Nothing to update' });
export type UpdateExamInput = z.infer<typeof updateExamSchema>;

export const examSubjectSetupSchema = z.object({
  subjects: z
    .array(
      z.object({
        subjectId: z.string().uuid('Choose a subject'),
        /** Defaults to the class scheme's maxMarks when omitted. */
        maxMarks: z.number().int().min(1, 'Max marks must be at least 1').max(1000).optional(),
      }),
    )
    .min(1, 'Choose at least one subject'),
});
export type ExamSubjectSetupInput = z.infer<typeof examSubjectSetupSchema>;

export const bulkMarkEntrySchema = z.object({
  classId: z.string().uuid('Choose a class'),
  subjectId: z.string().uuid('Choose a subject'),
  entries: z
    .array(
      z.object({
        enrollmentId: z.string().uuid('Choose a student'),
        marksObtained: z.number().min(0, 'Marks cannot be negative').max(1000),
        isAbsent: z.boolean().optional(),
      }),
    )
    .min(1, 'Enter at least one mark')
    .max(500),
});
export type BulkMarkEntryInput = z.infer<typeof bulkMarkEntrySchema>;

export const singleMarkEntrySchema = z.object({
  classId: z.string().uuid('Choose a class'),
  subjectId: z.string().uuid('Choose a subject'),
  enrollmentId: z.string().uuid('Choose a student'),
  marksObtained: z.number().min(0, 'Marks cannot be negative').max(1000),
  isAbsent: z.boolean().optional(),
});
export type SingleMarkEntryInput = z.infer<typeof singleMarkEntrySchema>;

export const correctMarkSchema = z.object({
  marksObtained: z.number().min(0, 'Marks cannot be negative').max(1000).optional(),
  isAbsent: z.boolean().optional(),
  reason: z.string().trim().min(3, 'A reason is required for a correction').max(500),
});
export type CorrectMarkInput = z.infer<typeof correctMarkSchema>;

export const promotionRuleSchema = z.object({
  academicYearId: z.string().uuid('Choose an academic year'),
  classId: z.string().uuid('Choose a class'),
  minPercent: z.number().min(0).max(100),
  minPerSubjectPercent: z.number().min(0).max(100).optional().nullable(),
  maxFailedSubjects: z.number().int().min(0).max(50).optional().nullable(),
  requireAttendancePercent: z.number().min(0).max(100).optional().nullable(),
});
export type PromotionRuleInput = z.infer<typeof promotionRuleSchema>;

export const updatePromotionRuleSchema = promotionRuleSchema.omit({ academicYearId: true, classId: true }).partial();
export type UpdatePromotionRuleInput = z.infer<typeof updatePromotionRuleSchema>;

export const promotionPreviewSchema = z.object({
  fromAcademicYearId: z.string().uuid('Choose the current academic year'),
  fromClassId: z.string().uuid('Choose a class'),
  toAcademicYearId: z.string().uuid('Choose the next academic year'),
  /** Defaults to the class one level above the source class in the target year. */
  toClassId: z.string().uuid('Choose a class').optional().nullable(),
  examId: z.string().uuid('Choose an exam'),
});
export type PromotionPreviewInput = z.infer<typeof promotionPreviewSchema>;

export const promotionOverrideSchema = z.object({
  outcome: z.enum(['PROMOTE', 'REPEAT']),
  toClassId: z.string().uuid('Choose a class').optional().nullable(),
  overrideReason: z.string().trim().min(3, 'A reason is required for a manual override').max(500),
});
export type PromotionOverrideInput = z.infer<typeof promotionOverrideSchema>;

export const examQuerySchema = z.object({
  academicYearId: z.string().uuid().optional(),
  termId: z.string().uuid().optional(),
  type: z.enum(EXAM_TYPES).optional(),
  status: z.enum(EXAM_STATUSES).optional(),
});
export type ExamQuery = z.infer<typeof examQuerySchema>;

/** One exam with its subject setup. */
export interface PublicExamSubject {
  id: string;
  examId: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  maxMarks: number;
}

export interface PublicExam {
  id: string;
  academicYearId: string;
  academicYearName: string;
  termId: string | null;
  termName: string | null;
  name: string;
  type: ExamType;
  startDate: string;
  endDate: string;
  status: ExamStatus;
  subjects: PublicExamSubject[];
  createdAt: string;
  updatedAt: string;
}

/** Phase 9 — one row of an exam date sheet (one class + subject). */
export interface PublicDateSheetRow {
  id: string;
  dateSheetId: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  invigilatorId: string | null;
  invigilatorName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Phase 9 — an exam's date sheet (at most one per exam). */
export interface PublicDateSheet {
  id: string;
  examId: string;
  examName: string;
  examType: ExamType;
  termName: string | null;
  academicYearName: string;
  startDate: string;
  endDate: string;
  status: DateSheetStatus;
  rows: PublicDateSheetRow[];
  createdAt: string;
  updatedAt: string;
}

/** Phase 9 — payload for adding one row to a date sheet. */
export interface CreateDateSheetRowInput {
  classId: string;
  subjectId: string;
  date: string;
  startTime: string;
  endTime: string;
  room?: string | null;
  invigilatorId?: string | null;
}

/** Phase 9 — payload for editing one date sheet row (all fields optional). */
export interface UpdateDateSheetRowInput {
  classId?: string;
  subjectId?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  room?: string | null;
  invigilatorId?: string | null;
}

/**
 * Phase 9 — admission print fee summary (pure).
 *
 * The paper admission form shows the monthly fee, the discount (flat amount
 * or percent of the monthly fee), the monthly fee after discount, the
 * one-time charges, and the total payable on admission (one-time charges +
 * first monthly fee after discount). Kept here (not in the web component)
 * so the arithmetic is unit-testable.
 */
export interface AdmissionFeeSummaryInput {
  monthlyFeeMinor?: number | null;
  discountAmountMinor?: number | null;
  discountPercent?: number | null;
  oneTime: { label: string; amountMinor: number }[];
}

export interface AdmissionFeeSummary {
  /** Flat discount in minor units actually applied (0 when none). */
  discountMinor: number;
  /** Monthly fee after discount (null when the monthly fee is unknown). */
  monthlyAfterDiscount: number | null;
  /** Sum of the one-time charges. */
  oneTimeTotal: number;
  /** One-time charges + first monthly fee after discount (null when the monthly fee is unknown). */
  totalPayableOnAdmission: number | null;
}

export function computeAdmissionFeeSummary(input: AdmissionFeeSummaryInput): AdmissionFeeSummary {
  const monthlyMinor = input.monthlyFeeMinor ?? null;
  const discountMinor =
    input.discountAmountMinor != null && input.discountAmountMinor > 0
      ? input.discountAmountMinor
      : input.discountPercent != null && input.discountPercent > 0 && monthlyMinor != null
        ? Math.round((monthlyMinor * input.discountPercent) / 100)
        : 0;
  const monthlyAfterDiscount =
    monthlyMinor != null ? Math.max(0, monthlyMinor - discountMinor) : null;
  const oneTimeTotal = input.oneTime.reduce((sum, c) => sum + c.amountMinor, 0);
  return {
    discountMinor,
    monthlyAfterDiscount,
    oneTimeTotal,
    totalPayableOnAdmission:
      monthlyAfterDiscount != null ? oneTimeTotal + monthlyAfterDiscount : null,
  };
}

/** One mark (a null marksObtained means no mark entered yet). */
export interface PublicMark {
  id: string | null;
  examId: string;
  enrollmentId: string;
  classId: string;
  subjectId: string;
  marksObtained: number | null;
  maxMarks: number;
  isAbsent: boolean;
  grade: string | null;
  percent: number | null;
  enteredByName: string | null;
  updatedAt: string | null;
}

/** One roster row for the mark-entry grid: the student plus their mark. */
export interface MarkGridRow {
  enrollmentId: string;
  studentId: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  rollNo: number | null;
  sectionName: string;
  mark: PublicMark | null;
}

/** Subject breakdown of one student's result. */
export interface ResultSubjectRow {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  isCore: boolean;
  maxMarks: number;
  marksObtained: number | null;
  isAbsent: boolean;
  percent: number | null;
  grade: string | null;
  passed: boolean | null;
}

/** One student's result for one exam. Positions are staff-only. */
export interface PublicResult {
  id: string;
  examId: string;
  examName: string;
  examType: ExamType;
  studentId: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  className: string;
  sectionName: string;
  rollNo: number | null;
  totalObtained: number;
  totalMax: number;
  percent: number;
  grade: string;
  positionInClass: number | null;
  positionInSection: number | null;
  status: ResultStatus;
  hasReportCard: boolean;
  subjects: ResultSubjectRow[];
}

/** Class results for one exam, with rankings. */
export interface ClassResults {
  examId: string;
  examName: string;
  examType: ExamType;
  classId: string;
  className: string;
  results: PublicResult[];
  averagePercent: number | null;
  passCount: number;
  failCount: number;
}

/** The report-card data rendered into the PDF and the print view. */
export interface ReportCardData {
  schoolName: string;
  examName: string;
  examType: ExamType;
  termName: string | null;
  academicYearName: string;
  student: { admissionNo: string; firstName: string; lastName: string; className: string; sectionName: string; rollNo: number | null };
  subjects: ResultSubjectRow[];
  totalObtained: number;
  totalMax: number;
  percent: number;
  grade: string;
  positionInClass: number | null;
  positionInSection: number | null;
  classSize: number;
  attendance: { workingDays: number; present: number; absent: number; late: number; leave: number; percent: number | null } | null;
  gradeBands: { grade: string; minPercent: number; maxPercent: number }[];
  /**
   * The student's result in the previous term of the same academic year
   * (Phase 8) — a compact 1st-Term summary shown on the term result card.
   * Null when there is no earlier term or no published result there.
   * The grading-scale legend itself is never printed on the card.
   */
  previousTerm: {
    termName: string;
    examName: string;
    totalObtained: number;
    totalMax: number;
    percent: number;
    grade: string;
  } | null;
  generatedAt: string;
}

/** One term's row of a Final (annual) Result card (Phase 8). */
export interface FinalResultTermRow {
  termId: string;
  termName: string;
  sequence: number;
  examCount: number;
  totalObtained: number;
  totalMax: number;
  percent: number;
  grade: string;
}

/**
 * Final (annual) Result card (Phase 8): a read-only derived view, one per
 * student per academic year. Each term with a published result contributes
 * a row; the overall % is the aggregate of ALL the student's published
 * marks in the year (total obtained ÷ total max × 100), not an average of
 * the term percentages, and its grade comes from the same grading scale.
 */
export interface FinalResultCardData {
  schoolName: string;
  academicYearName: string;
  student: { admissionNo: string; firstName: string; lastName: string; className: string; sectionName: string; rollNo: number | null };
  terms: FinalResultTermRow[];
  overall: { totalObtained: number; totalMax: number; percent: number; grade: string };
  generatedAt: string;
}

/** One promotion rule. */
export interface PublicPromotionRule {
  id: string;
  academicYearId: string;
  classId: string;
  minPercent: number;
  minPerSubjectPercent: number | null;
  maxFailedSubjects: number | null;
  requireAttendancePercent: number | null;
}

/** One decision row of a promotion preview/run. */
export interface PromotionDecisionRow {
  id: string;
  studentId: string;
  admissionNo: string;
  firstName: string;
  lastName: string;
  sectionName: string;
  rollNo: number | null;
  outcome: PromotionOutcome;
  toClassId: string | null;
  toClassName: string | null;
  overallPercent: number | null;
  grade: string | null;
  failedSubjects: number;
  attendancePercent: number | null;
  isBorderline: boolean;
  reason: string | null;
  overrideReason: string | null;
  decidedByName: string | null;
}

export interface PromotionRunSummary {
  id: string;
  fromYearId: string;
  fromYearName: string;
  toYearId: string;
  toYearName: string;
  fromClassId: string;
  fromClassName: string;
  toClassId: string | null;
  toClassName: string | null;
  isGraduating: boolean;
  examId: string;
  examName: string;
  status: PromotionRunStatus;
  rule: PublicPromotionRule;
  promoteCount: number;
  repeatCount: number;
  borderlineCount: number;
  totalCount: number;
  decisions: PromotionDecisionRow[];
  createdAt: string;
  updatedAt: string;
}

// ── Module 6 — Teachers & Salaries ────────────────────────────────────────

export const TEACHER_STATUSES = ['ACTIVE', 'ON_LEAVE', 'LEFT'] as const;
export type TeacherStatus = (typeof TEACHER_STATUSES)[number];

export const TEACHER_STATUS_LABELS: Record<TeacherStatus, string> = {
  ACTIVE: 'Active',
  ON_LEAVE: 'On leave',
  LEFT: 'Left',
};

export const LEAVE_TYPES = ['SICK', 'CASUAL', 'ANNUAL', 'UNPAID'] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export const LEAVE_TYPE_LABELS: Record<LeaveType, string> = {
  SICK: 'Sick leave',
  CASUAL: 'Casual leave',
  ANNUAL: 'Annual leave',
  UNPAID: 'Unpaid leave',
};

export const LEAVE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];

export const LEAVE_STATUS_LABELS: Record<LeaveStatus, string> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

export const SALARY_COMPONENT_TYPES = ['ALLOWANCE', 'DEDUCTION'] as const;
export type SalaryComponentType = (typeof SALARY_COMPONENT_TYPES)[number];

export const ADVANCE_STATUSES = ['ACTIVE', 'RECOVERED', 'CANCELLED'] as const;
export type AdvanceStatus = (typeof ADVANCE_STATUSES)[number];

export const ADVANCE_STATUS_LABELS: Record<AdvanceStatus, string> = {
  ACTIVE: 'Active',
  RECOVERED: 'Recovered',
  CANCELLED: 'Cancelled',
};

export const PAYROLL_RUN_STATUSES = ['DRAFT', 'APPROVED', 'PAID'] as const;
export type PayrollRunStatus = (typeof PAYROLL_RUN_STATUSES)[number];

export const PAYROLL_RUN_STATUS_LABELS: Record<PayrollRunStatus, string> = {
  DRAFT: 'Draft',
  APPROVED: 'Approved',
  PAID: 'Paid',
};

export const PAYSLIP_STATUSES = ['UNPAID', 'PARTIAL', 'PAID'] as const;
export type PayslipStatus = (typeof PAYSLIP_STATUSES)[number];

export const PAYSLIP_STATUS_LABELS: Record<PayslipStatus, string> = {
  UNPAID: 'Unpaid',
  PARTIAL: 'Partially paid',
  PAID: 'Paid',
};

/** Roles that manage teachers (profiles, assignments, leave decisions). */
export const TEACHER_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN'];
/** Roles that own payroll day-to-day (structures, advances, runs, payments). */
export const PAYROLL_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'];
/** Roles that may approve a payroll run (Admin/Principal per the matrix). */
export const PAYROLL_APPROVERS: Role[] = ['SUPER_ADMIN', 'ADMIN'];
/** Roles that may read teacher profiles (accountant needs them for payroll). */
export const TEACHER_READERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'];

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export const qualificationSchema = z.object({
  title: z.string().trim().min(1, 'Qualification title is required').max(200),
  institution: z.string().trim().max(200).optional(),
  year: z.number().int().min(1950).max(2100).optional(),
});
export type QualificationInput = z.infer<typeof qualificationSchema>;

export const createTeacherLoginSchema = z.object({
  email: emailSchema,
  firstName: z.string().trim().min(1, 'First name is required').max(100),
  lastName: z.string().trim().min(1, 'Last name is required').max(100),
  phone: z.string().trim().max(30).optional(),
  /** Omitted → a random temporary password is generated and returned once. */
  password: passwordSchema.optional(),
});
export type CreateTeacherLoginInput = z.infer<typeof createTeacherLoginSchema>;

export const createTeacherSchema = z
  .object({
    /** Existing TEACHER user to attach the profile to. */
    userId: z.string().uuid().optional(),
    /** Or create the login in the same call (Module 2 guardian-login pattern). */
    createLogin: createTeacherLoginSchema.optional(),
    /** Omitted → auto-generated EMP-NNNN. */
    employeeNo: z.string().trim().min(1).max(20).optional(),
    designation: z.string().trim().min(1, 'Designation is required').max(200),
    qualifications: z.array(qualificationSchema).max(20).default([]),
    dateOfJoining: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD'),
    bankDetails: z.string().trim().max(500).optional(),
  })
  .refine((v) => Boolean(v.userId) !== Boolean(v.createLogin), {
    message: 'Provide either userId or createLogin, not both',
  });
export type CreateTeacherInput = z.infer<typeof createTeacherSchema>;

export const updateTeacherSchema = z.object({
  designation: z.string().trim().min(1).max(200).optional(),
  qualifications: z.array(qualificationSchema).max(20).optional(),
  dateOfJoining: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD').optional(),
  bankDetails: z.string().trim().max(500).nullable().optional(),
  status: z.enum(TEACHER_STATUSES).optional(),
});
export type UpdateTeacherInput = z.infer<typeof updateTeacherSchema>;

export const teacherQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  subjectId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  status: z.enum(TEACHER_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type TeacherQuery = z.infer<typeof teacherQuerySchema>;

export const teacherAssignmentSchema = z
  .object({
    /** Assign as the subject teacher of this class/subject. */
    classId: z.string().uuid().optional(),
    subjectId: z.string().uuid().optional(),
    /** Or assign as class teacher of this section. */
    sectionId: z.string().uuid().optional(),
  })
  .refine(
    (v) => (v.classId && v.subjectId && !v.sectionId) || (!v.classId && !v.subjectId && v.sectionId),
    { message: 'Provide classId + subjectId, or sectionId' },
  );
export type TeacherAssignmentInput = z.infer<typeof teacherAssignmentSchema>;

export const salaryComponentSchema = z
  .object({
    name: z.string().trim().min(1, 'Component name is required').max(200),
    type: z.enum(SALARY_COMPONENT_TYPES),
    amountMinor: z.number().int().min(0).optional(),
    percentOfBase: z.number().int().min(0).max(100).optional(),
    sortOrder: z.number().int().min(0).default(0),
  })
  .refine((v) => (v.amountMinor === undefined) !== (v.percentOfBase === undefined), {
    message: 'Provide exactly one of amountMinor or percentOfBase',
  });
export type SalaryComponentInput = z.infer<typeof salaryComponentSchema>;

export const createSalaryStructureSchema = z.object({
  baseMinor: z.number().int().min(0, 'Base salary must be 0 or more'),
  effectiveFrom: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD'),
  components: z.array(salaryComponentSchema).max(50).default([]),
});
export type CreateSalaryStructureInput = z.infer<typeof createSalaryStructureSchema>;

export const createAdvanceSchema = z.object({
  amountMinor: z.number().int().min(1, 'Advance amount must be at least 1'),
  recoveryPerMonthMinor: z.number().int().min(1, 'Monthly recovery must be at least 1'),
});
export type CreateAdvanceInput = z.infer<typeof createAdvanceSchema>;

export const markStaffAttendanceSchema = z.object({
  date: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD'),
  entries: z
    .array(
      z.object({
        staffProfileId: z.string().uuid(),
        status: z.enum(ATTENDANCE_STATUSES),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .min(1, 'At least one entry is required')
    .max(200),
  reason: z.string().trim().max(500).optional(),
});
export type MarkStaffAttendanceInput = z.infer<typeof markStaffAttendanceSchema>;

export const correctStaffAttendanceSchema = z.object({
  status: z.enum(ATTENDANCE_STATUSES).optional(),
  note: z.string().trim().max(500).nullable().optional(),
  reason: z.string().trim().min(1, 'A reason is required to correct a record').max(500),
});
export type CorrectStaffAttendanceInput = z.infer<typeof correctStaffAttendanceSchema>;

export const staffAttendanceQuerySchema = z.object({
  date: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD'),
});
export type StaffAttendanceQuery = z.infer<typeof staffAttendanceQuerySchema>;

export const staffAttendanceHistoryQuerySchema = z.object({
  from: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD').optional(),
  to: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD').optional(),
});
export type StaffAttendanceHistoryQuery = z.infer<typeof staffAttendanceHistoryQuerySchema>;

export const createLeaveSchema = z
  .object({
    /** Admins may file leave for any teacher; teachers file for themselves. */
    staffProfileId: z.string().uuid().optional(),
    type: z.enum(LEAVE_TYPES),
    fromDate: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD'),
    toDate: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD'),
    reason: z.string().trim().min(1, 'A reason is required').max(1000),
  })
  .refine((v) => v.fromDate <= v.toDate, { message: '"fromDate" must be on or before "toDate"' });
export type CreateLeaveInput = z.infer<typeof createLeaveSchema>;

export const decideLeaveSchema = z.object({
  decisionNote: z.string().trim().max(1000).optional(),
});
export type DecideLeaveInput = z.infer<typeof decideLeaveSchema>;

export const leaveQuerySchema = z.object({
  staffProfileId: z.string().uuid().optional(),
  status: z.enum(LEAVE_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
export type LeaveQuery = z.infer<typeof leaveQuerySchema>;

export const generatePayrollSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2000).max(2100),
  academicYearId: z.string().uuid().optional(),
});
export type GeneratePayrollInput = z.infer<typeof generatePayrollSchema>;

export const recordPayrollPaymentSchema = z.object({
  amountMinor: z.number().int().min(1, 'Payment amount must be at least 1'),
  method: z.enum(['CASH', 'CARD', 'BANK', 'ONLINE'] as const),
  reference: z.string().trim().max(200).optional(),
  paidAt: z.string().regex(DATE_PATTERN, 'Date must be YYYY-MM-DD').optional(),
});
export type RecordPayrollPaymentInput = z.infer<typeof recordPayrollPaymentSchema>;

export const voidPayrollPaymentSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required to void a payment').max(500),
});
export type VoidPayrollPaymentInput = z.infer<typeof voidPayrollPaymentSchema>;

/** One teacher profile (list view). */
export interface PublicTeacher {
  id: string;
  userId: string;
  employeeNo: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  designation: string;
  dateOfJoining: string;
  status: TeacherStatus;
  /** True when a profile photo has been uploaded (StaffProfile.photoFileId). */
  hasPhoto: boolean;
  classNames: string[];
  subjectNames: string[];
}

export interface TeacherAssignmentRow {
  kind: 'SUBJECT' | 'CLASS_TEACHER';
  classId: string;
  className: string;
  sectionId: string | null;
  sectionName: string | null;
  subjectId: string | null;
  subjectName: string | null;
}

/** One teacher profile with everything the detail page needs. */
export interface PublicTeacherDetail extends PublicTeacher {
  qualifications: QualificationInput[];
  bankDetails: string | null;
  assignments: TeacherAssignmentRow[];
  attendanceSummary: AttendanceSummary | null;
  leaveRequests: PublicLeaveRequest[];
  salaryStructures: PublicSalaryStructure[];
  advances: PublicAdvance[];
  payslips: PublicPayslip[];
}

export interface PublicSalaryComponent {
  id: string;
  name: string;
  type: SalaryComponentType;
  amountMinor: number | null;
  percentOfBase: number | null;
  sortOrder: number;
}

export interface PublicSalaryStructure {
  id: string;
  staffProfileId: string;
  baseMinor: number;
  effectiveFrom: string;
  effectiveTo: string | null;
  components: PublicSalaryComponent[];
  createdAt: string;
}

export interface PublicAdvance {
  id: string;
  staffProfileId: string;
  amountMinor: number;
  recoveryPerMonthMinor: number;
  balanceMinor: number;
  status: AdvanceStatus;
  requestedAt: string;
  recoveredAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
}

export interface StaffAttendanceRow {
  staffProfileId: string;
  employeeNo: string;
  firstName: string;
  lastName: string;
  designation: string;
  recordId: string | null;
  status: AttendanceStatus | null;
  note: string | null;
  markedByName: string | null;
  onApprovedLeave: boolean;
}

export interface StaffAttendanceRoster {
  date: string;
  isWorkingDay: boolean;
  workingDayNote: string | null;
  roster: StaffAttendanceRow[];
}

export interface PublicStaffAttendanceRecord {
  id: string;
  staffProfileId: string;
  date: string;
  status: AttendanceStatus;
  note: string | null;
  markedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicLeaveRequest {
  id: string;
  staffProfileId: string;
  employeeNo: string;
  firstName: string;
  lastName: string;
  type: LeaveType;
  fromDate: string;
  toDate: string;
  workingDays: number;
  reason: string;
  status: LeaveStatus;
  decidedByName: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  createdAt: string;
}

export interface PayslipRow {
  id: string;
  slipNo: string;
  staffProfileId: string;
  employeeNo: string;
  firstName: string;
  lastName: string;
  designation: string;
  grossMinor: number;
  deductionsMinor: number;
  advanceRecoveredMinor: number;
  netMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  status: PayslipStatus;
  paidAt: string | null;
}

export interface PublicPayrollRun {
  id: string;
  academicYearId: string;
  academicYearName: string;
  month: number;
  year: number;
  status: PayrollRunStatus;
  approvedByName: string | null;
  approvedAt: string | null;
  payslipCount: number;
  grossMinor: number;
  deductionsMinor: number;
  advanceRecoveredMinor: number;
  netMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicPayrollRunDetail extends PublicPayrollRun {
  payslips: PayslipRow[];
  skipped: { staffProfileId: string; employeeNo: string; firstName: string; lastName: string; reason: string }[];
}

export interface PayslipComponentRow {
  name: string;
  type: SalaryComponentType;
  amountMinor: number;
}

export interface PublicPayslip {
  id: string;
  runId: string;
  staffProfileId: string;
  employeeNo: string;
  firstName: string;
  lastName: string;
  designation: string;
  slipNo: string;
  month: number;
  year: number;
  runStatus: PayrollRunStatus;
  grossMinor: number;
  deductionsMinor: number;
  advanceRecoveredMinor: number;
  netMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  status: PayslipStatus;
  paidAt: string | null;
  baseMinor: number;
  allowances: PayslipComponentRow[];
  deductions: PayslipComponentRow[];
  advanceBreakdown: { advanceId: string; recoveredMinor: number }[];
  createdAt: string;
}

export interface PublicPayrollPayment {
  id: string;
  payslipId: string;
  amountMinor: number;
  method: 'CASH' | 'CARD' | 'BANK' | 'ONLINE';
  reference: string | null;
  paidAt: string;
  receivedByName: string | null;
  status: 'POSTED' | 'VOID';
  voidReason: string | null;
  createdAt: string;
}

export interface PayrollReport {
  month: number;
  year: number;
  academicYearId: string;
  runs: { runId: string; status: PayrollRunStatus }[];
  grossMinor: number;
  deductionsMinor: number;
  advanceRecoveredMinor: number;
  netMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  payslipCount: number;
  paidCount: number;
  partialCount: number;
  unpaidCount: number;
  advancesOutstandingMinor: number;
  activeAdvanceCount: number;
}

/** Result of a staff attendance marking save. */
export interface MarkStaffAttendanceResult {
  date: string;
  isWorkingDay: boolean;
  created: number;
  updated: number;
  unchanged: number;
}

/** Today's staff attendance summary (for the dashboard). */
export interface StaffTodaySummary {
  date: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
  unmarked: number;
  total: number;
  teachers: {
    staffProfileId: string;
    employeeNo: string;
    firstName: string;
    lastName: string;
    designation: string;
    status: AttendanceStatus | null;
  }[];
}

// ── Expenses (Module 7) ────────────────────────────────────────────────────

export const EXPENSE_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'PAID', 'VOID'] as const;
export type ExpenseStatus = (typeof EXPENSE_STATUSES)[number];

export const EXPENSE_STATUS_LABELS: Record<ExpenseStatus, string> = {
  PENDING: 'Pending approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  PAID: 'Paid',
  VOID: 'Void',
};

/** Statuses counted in expense reports (money committed or spent). */
export const REPORTABLE_EXPENSE_STATUSES: ExpenseStatus[] = ['APPROVED', 'PAID'];

/** Roles that may record expenses (create, edit while pending, mark paid, receipts). */
export const EXPENSE_RECORDERS: Role[] = ['SUPER_ADMIN', 'ACCOUNTANT'];
/** Roles that may approve or reject expenses. */
export const EXPENSE_APPROVERS: Role[] = ['SUPER_ADMIN', 'ADMIN'];
/** All staff roles with any expense access (teachers, students and parents have none). */
export const EXPENSE_STAFF: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'];

export const createExpenseCategorySchema = z.object({
  name: z.string().trim().min(1, 'Category name is required').max(100),
  description: z.string().trim().max(500).optional(),
});
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;

export const updateExpenseCategorySchema = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;

export const createVendorSchema = z.object({
  name: z.string().trim().min(1, 'Vendor name is required').max(200),
  contact: z.string().trim().max(200).optional(),
  phone: z.string().trim().max(50).optional(),
  email: z.string().trim().email('Enter a valid email address').max(200).optional(),
  address: z.string().trim().max(500).optional(),
  bankDetails: z.string().trim().max(500).optional(),
});
export type CreateVendorInput = z.infer<typeof createVendorSchema>;

export const updateVendorSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  contact: z.string().trim().max(200).nullable().optional(),
  phone: z.string().trim().max(50).nullable().optional(),
  email: z.string().trim().email('Enter a valid email address').max(200).nullable().optional(),
  address: z.string().trim().max(500).nullable().optional(),
  bankDetails: z.string().trim().max(500).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateVendorInput = z.infer<typeof updateVendorSchema>;

export const createExpenseSchema = z.object({
  categoryId: z.string().uuid('Choose a category'),
  vendorId: z.string().uuid().optional(),
  amountMinor: z.number().int().min(1, 'Amount must be greater than zero').max(100_000_000),
  expenseDate: dateStringSchema,
  description: z.string().trim().min(1, 'Description is required').max(500),
  paymentMethod: z.enum(PAYMENT_METHODS),
});
export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;

export const updateExpenseSchema = z.object({
  categoryId: z.string().uuid().optional(),
  vendorId: z.string().uuid().nullable().optional(),
  amountMinor: z.number().int().min(1, 'Amount must be greater than zero').max(100_000_000).optional(),
  expenseDate: dateStringSchema.optional(),
  description: z.string().trim().min(1).max(500).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS).optional(),
});
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;

export const expenseQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  categoryId: z.string().uuid().optional(),
  vendorId: z.string().uuid().optional(),
  status: z.enum(EXPENSE_STATUSES).optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  sort: z.enum(['expenseDate', 'amountMinor', 'createdAt']).default('expenseDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type ExpenseQuery = z.infer<typeof expenseQuerySchema>;

export const approveExpenseSchema = z.object({
  note: z.string().trim().max(500).optional(),
});
export type ApproveExpenseInput = z.infer<typeof approveExpenseSchema>;

export const rejectExpenseSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});
export type RejectExpenseInput = z.infer<typeof rejectExpenseSchema>;

export const markExpensePaidSchema = z.object({
  paidAt: dateStringSchema.optional(),
});
export type MarkExpensePaidInput = z.infer<typeof markExpensePaidSchema>;

export const voidExpenseSchema = z.object({
  reason: z.string().trim().min(1, 'A reason is required').max(500),
});
export type VoidExpenseInput = z.infer<typeof voidExpenseSchema>;

export const monthlyExpenseReportQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
  month: z.coerce.number().int().min(1).max(12),
});
export type MonthlyExpenseReportQuery = z.infer<typeof monthlyExpenseReportQuerySchema>;

export const yearlyExpenseReportQuerySchema = z.object({
  year: z.coerce.number().int().min(2000).max(2100),
});
export type YearlyExpenseReportQuery = z.infer<typeof yearlyExpenseReportQuerySchema>;

/** One expense category with its usage totals (reportable expenses only). */
export interface PublicExpenseCategory {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  expenseCount: number;
  totalMinor: number;
  createdAt: string;
  updatedAt: string;
}

/** One vendor with its usage totals (reportable expenses only). */
export interface PublicVendor {
  id: string;
  name: string;
  contact: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  isActive: boolean;
  expenseCount: number;
  totalMinor: number;
  createdAt: string;
  updatedAt: string;
}

/** One expense, as returned by the API. */
export interface PublicExpense {
  id: string;
  categoryId: string;
  categoryName: string;
  vendorId: string | null;
  vendorName: string | null;
  amountMinor: number;
  expenseDate: string;
  description: string;
  paymentMethod: PaymentMethod;
  status: ExpenseStatus;
  receiptFileId: string | null;
  receiptFileName: string | null;
  approvedByName: string | null;
  approvedAt: string | null;
  rejectReason: string | null;
  paidAt: string | null;
  paidByName: string | null;
  voidReason: string | null;
  voidedAt: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Totals for one category inside a report. */
export interface ExpenseCategoryTotal {
  categoryId: string;
  categoryName: string;
  totalMinor: number;
  expenseCount: number;
}

/** Totals for one vendor inside a report. */
export interface ExpenseVendorTotal {
  vendorId: string;
  vendorName: string;
  totalMinor: number;
  expenseCount: number;
}

/** Totals for one payment method inside a report. */
export interface ExpenseMethodTotal {
  method: PaymentMethod;
  totalMinor: number;
  expenseCount: number;
}

/** Totals for one calendar month inside a yearly report. */
export interface ExpenseMonthTotal {
  month: string;
  totalMinor: number;
  expenseCount: number;
}

/** Monthly expense report: totals plus breakdowns by category, vendor and method. */
export interface ExpenseMonthlyReport {
  year: number;
  month: number;
  totalMinor: number;
  expenseCount: number;
  byCategory: ExpenseCategoryTotal[];
  byVendor: ExpenseVendorTotal[];
  byPaymentMethod: ExpenseMethodTotal[];
}

/**
 * Yearly expense report: totals plus a 12-month series (zero-filled, so the
 * dashboard income-vs-expenses chart can consume it directly) and breakdowns
 * by category and vendor.
 */
export interface ExpenseYearlyReport {
  year: number;
  totalMinor: number;
  expenseCount: number;
  byMonth: ExpenseMonthTotal[];
  byCategory: ExpenseCategoryTotal[];
  byVendor: ExpenseVendorTotal[];
}

// ── Inventory — Books & Uniforms (Module 8) ───────────────────────────────

export const INVENTORY_ITEM_TYPES = ['BOOK', 'UNIFORM', 'OTHER'] as const;
export type InventoryItemType = (typeof INVENTORY_ITEM_TYPES)[number];

export const INVENTORY_ITEM_TYPE_LABELS: Record<InventoryItemType, string> = {
  BOOK: 'Book',
  UNIFORM: 'Uniform',
  OTHER: 'Other',
};

export const STOCK_MOVEMENT_TYPES = ['PURCHASE', 'SALE', 'ISSUE', 'RETURN', 'ADJUSTMENT'] as const;
export type StockMovementType = (typeof STOCK_MOVEMENT_TYPES)[number];

export const STOCK_MOVEMENT_TYPE_LABELS: Record<StockMovementType, string> = {
  PURCHASE: 'Purchase',
  SALE: 'Sale',
  ISSUE: 'Issue',
  RETURN: 'Return',
  ADJUSTMENT: 'Adjustment',
};

export const PURCHASE_STATUSES = ['PENDING', 'RECEIVED', 'CANCELLED'] as const;
export type PurchaseStatus = (typeof PURCHASE_STATUSES)[number];

export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  PENDING: 'Pending',
  RECEIVED: 'Received',
  CANCELLED: 'Cancelled',
};

export const INVENTORY_BILLING_TYPES = ['DIRECT', 'INVOICE'] as const;
export type InventoryBillingType = (typeof INVENTORY_BILLING_TYPES)[number];

export const INVENTORY_BILLING_TYPE_LABELS: Record<InventoryBillingType, string> = {
  DIRECT: 'Paid directly',
  INVOICE: 'Charged to invoice',
};

export const INVENTORY_SALE_STATUSES = ['COMPLETED', 'VOID'] as const;
export type InventorySaleStatus = (typeof INVENTORY_SALE_STATUSES)[number];

export const INVENTORY_SALE_STATUS_LABELS: Record<InventorySaleStatus, string> = {
  COMPLETED: 'Completed',
  VOID: 'Void',
};

export const INVENTORY_CHARGE_STATUSES = ['PENDING', 'APPLIED', 'REVERSED'] as const;
export type InventoryChargeStatus = (typeof INVENTORY_CHARGE_STATUSES)[number];

export const INVENTORY_CHARGE_STATUS_LABELS: Record<InventoryChargeStatus, string> = {
  PENDING: 'Pending — next invoice',
  APPLIED: 'Applied to invoice',
  REVERSED: 'Reversed',
};

/** Roles that manage inventory day-to-day (architecture §12 matrix: Full). */
export const INVENTORY_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT'];
/** Roles that may read stock levels (matrix: Teacher R-stock levels). */
export const INVENTORY_STOCK_READERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'ACCOUNTANT', 'TEACHER'];

export const createInventoryItemSchema = z.object({
  name: z.string().min(1).max(200),
  type: z.enum(INVENTORY_ITEM_TYPES),
  category: z.string().max(100).optional(),
  description: z.string().max(1000).optional(),
  variants: z
    .array(
      z.object({
        name: z.string().min(1).max(100),
        sku: z.string().min(1).max(50),
        unitPriceMinor: z.number().int().min(0),
        lowStockThreshold: z.number().int().min(0).default(0),
      }),
    )
    .min(1, 'At least one variant is required'),
});
export type CreateInventoryItemInput = z.infer<typeof createInventoryItemSchema>;

export const updateInventoryItemSchema = z.object({
  name: z.string().min(1).max(200).optional(),
  type: z.enum(INVENTORY_ITEM_TYPES).optional(),
  category: z.string().max(100).nullable().optional(),
  description: z.string().max(1000).nullable().optional(),
  isActive: z.boolean().optional(),
});
export type UpdateInventoryItemInput = z.infer<typeof updateInventoryItemSchema>;

export const createInventoryVariantSchema = z.object({
  name: z.string().min(1).max(100),
  sku: z.string().min(1).max(50),
  unitPriceMinor: z.number().int().min(0),
  lowStockThreshold: z.number().int().min(0).default(0),
});
export type CreateInventoryVariantInput = z.infer<typeof createInventoryVariantSchema>;

export const updateInventoryVariantSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  sku: z.string().min(1).max(50).optional(),
  unitPriceMinor: z.number().int().min(0).optional(),
  lowStockThreshold: z.number().int().min(0).optional(),
  isActive: z.boolean().optional(),
});
export type UpdateInventoryVariantInput = z.infer<typeof updateInventoryVariantSchema>;

export const inventoryItemQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().optional(),
  type: z.enum(INVENTORY_ITEM_TYPES).optional(),
  category: z.string().optional(),
  lowStockOnly: z.coerce.boolean().optional(),
  includeInactive: z.coerce.boolean().optional(),
  sort: z.enum(['name', 'createdAt', 'stock']).default('name'),
  order: z.enum(['asc', 'desc']).default('asc'),
});
export type InventoryItemQuery = z.infer<typeof inventoryItemQuerySchema>;

export const createPurchaseSchema = z.object({
  vendorId: z.string().uuid(),
  purchaseDate: dateStringSchema,
  reference: z.string().max(100).optional(),
  notes: z.string().max(1000).optional(),
  lines: z
    .array(
      z.object({
        variantId: z.string().uuid(),
        quantity: z.number().int().min(1),
        unitCostMinor: z.number().int().min(0),
      }),
    )
    .min(1, 'At least one line is required'),
});
export type CreatePurchaseInput = z.infer<typeof createPurchaseSchema>;

export const purchaseQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  vendorId: z.string().uuid().optional(),
  status: z.enum(PURCHASE_STATUSES).optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  sort: z.enum(['purchaseDate', 'createdAt', 'totalMinor']).default('purchaseDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type PurchaseQuery = z.infer<typeof purchaseQuerySchema>;

export const createSaleSchema = z.object({
  studentId: z.string().uuid(),
  saleDate: dateStringSchema,
  billingType: z.enum(INVENTORY_BILLING_TYPES),
  paymentMethod: z.enum(['CASH', 'CARD', 'BANK', 'ONLINE'] as const).optional(),
  lines: z
    .array(
      z.object({
        variantId: z.string().uuid(),
        quantity: z.number().int().min(1),
      }),
    )
    .min(1, 'At least one line is required'),
});
export type CreateSaleInput = z.infer<typeof createSaleSchema>;

export const saleQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  studentId: z.string().uuid().optional(),
  classId: z.string().uuid().optional(),
  billingType: z.enum(INVENTORY_BILLING_TYPES).optional(),
  status: z.enum(INVENTORY_SALE_STATUSES).optional(),
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  sort: z.enum(['saleDate', 'createdAt', 'totalMinor']).default('saleDate'),
  order: z.enum(['asc', 'desc']).default('desc'),
});
export type SaleQuery = z.infer<typeof saleQuerySchema>;

export const voidSaleSchema = z.object({
  reason: z.string().min(1).max(500),
});
export type VoidSaleInput = z.infer<typeof voidSaleSchema>;

export const adjustStockSchema = z.object({
  variantId: z.string().uuid(),
  quantityDelta: z.number().int().refine((n) => n !== 0, 'Quantity change cannot be zero'),
  reason: z.string().min(1).max(500),
});
export type AdjustStockInput = z.infer<typeof adjustStockSchema>;

export const salesReportQuerySchema = z.object({
  from: dateStringSchema.optional(),
  to: dateStringSchema.optional(),
  classId: z.string().uuid().optional(),
});
export type SalesReportQuery = z.infer<typeof salesReportQuerySchema>;

/** One item variant with its derived stock (sum of its movements). */
export interface PublicInventoryVariant {
  id: string;
  itemId: string;
  name: string;
  sku: string;
  unitPriceMinor: number;
  lowStockThreshold: number;
  lastUnitCostMinor: number;
  isActive: boolean;
  /** Derived stock on hand — sum of the variant's stock movements. */
  stock: number;
  isLowStock: boolean;
  createdAt: string;
  updatedAt: string;
}

/** One inventory item with its variants and derived stock totals. */
export interface PublicInventoryItem {
  id: string;
  name: string;
  type: InventoryItemType;
  category: string | null;
  description: string | null;
  isActive: boolean;
  /** Sum of all variants' derived stock. */
  totalStock: number;
  /** Sum of variant stock × last purchase cost (last-cost valuation). */
  valuationMinor: number;
  isLowStock: boolean;
  variants: PublicInventoryVariant[];
  createdAt: string;
  updatedAt: string;
}

/** One stock-movement ledger row. */
export interface PublicStockMovement {
  id: string;
  variantId: string;
  variantName: string;
  variantSku: string;
  itemId: string;
  itemName: string;
  type: StockMovementType;
  quantity: number;
  unitCostMinor: number;
  studentId: string | null;
  studentName: string | null;
  saleId: string | null;
  saleNo: string | null;
  purchaseId: string | null;
  purchaseNo: string | null;
  reason: string | null;
  createdByName: string | null;
  createdAt: string;
}

/** One purchase order line. */
export interface PublicPurchaseLine {
  id: string;
  variantId: string;
  variantName: string;
  variantSku: string;
  itemId: string;
  itemName: string;
  quantity: number;
  unitCostMinor: number;
  amountMinor: number;
}

/** One purchase order, as returned by the API. */
export interface PublicPurchase {
  id: string;
  purchaseNo: string;
  vendorId: string;
  vendorName: string;
  purchaseDate: string;
  status: PurchaseStatus;
  reference: string | null;
  notes: string | null;
  totalMinor: number;
  receivedAt: string | null;
  receivedByName: string | null;
  lines: PublicPurchaseLine[];
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

/** One sale/issue line (unit price snapshotted at sale time). */
export interface PublicSaleLine {
  id: string;
  variantId: string;
  variantName: string;
  variantSku: string;
  itemId: string;
  itemName: string;
  quantity: number;
  unitPriceMinor: number;
  amountMinor: number;
}

/** The invoice charge attached to an invoiced sale. */
export interface PublicInventoryCharge {
  id: string;
  saleId: string;
  amountMinor: number;
  status: InventoryChargeStatus;
  invoiceId: string | null;
  invoiceNo: string | null;
  invoiceItemId: string | null;
  appliedAt: string | null;
  reversedAt: string | null;
}

/** One sale/issue to a student, as returned by the API. */
export interface PublicInventorySale {
  id: string;
  saleNo: string;
  /** Derived from the sale number: SAL-2026-0001 → INV-SAL-2026-0001. */
  invoiceNo: string;
  studentId: string;
  studentName: string;
  admissionNo: string;
  className: string | null;
  sectionName: string | null;
  saleDate: string;
  billingType: InventoryBillingType;
  paymentMethod: PaymentMethod | null;
  status: InventorySaleStatus;
  totalMinor: number;
  voidReason: string | null;
  voidedAt: string | null;
  issuedByName: string | null;
  charge: PublicInventoryCharge | null;
  lines: PublicSaleLine[];
  createdAt: string;
  updatedAt: string;
}

/** One low-stock variant, for the alert list and the dashboard. */
export interface LowStockRow {
  variantId: string;
  variantName: string;
  variantSku: string;
  itemId: string;
  itemName: string;
  itemType: InventoryItemType;
  stock: number;
  lowStockThreshold: number;
  unitPriceMinor: number;
  lastUnitCostMinor: number;
}

/** Inventory valuation report: stock on hand × last purchase cost. */
export interface InventoryValuationReport {
  totalMinor: number;
  totalUnits: number;
  byItem: {
    itemId: string;
    itemName: string;
    itemType: InventoryItemType;
    units: number;
    valueMinor: number;
    variants: {
      variantId: string;
      variantName: string;
      variantSku: string;
      stock: number;
      unitCostMinor: number;
      valueMinor: number;
    }[];
  }[];
}

/** Sales report: totals plus breakdowns by item, class and month. */
export interface InventorySalesReport {
  from: string;
  to: string;
  totalMinor: number;
  saleCount: number;
  totalUnits: number;
  directMinor: number;
  invoicedMinor: number;
  byItem: { itemId: string; itemName: string; units: number; totalMinor: number }[];
  byClass: { classId: string; className: string; units: number; totalMinor: number }[];
  byMonth: { month: string; units: number; totalMinor: number }[];
}

// ── Syllabus (Module 9) ─────────────────────────────────────────────────────

export const SYLLABUS_TOPIC_STATUSES = ['NOT_STARTED', 'IN_PROGRESS', 'DONE'] as const;
export type SyllabusTopicStatus = (typeof SYLLABUS_TOPIC_STATUSES)[number];

export const SYLLABUS_TOPIC_STATUS_LABELS: Record<SyllabusTopicStatus, string> = {
  NOT_STARTED: 'Not started',
  IN_PROGRESS: 'In progress',
  DONE: 'Done',
};

/** Roles that may create/edit syllabi and track completion (matrix §12: Full for staff admins, Partial for teachers on their own class-subjects). */
export const SYLLABUS_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'];
/** Roles that may read syllabi (matrix §12: Student/Parent read-only for their own classes; Accountant has no access). */
export const SYLLABUS_READERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'];

export const createSyllabusSchema = z.object({
  classId: z.string().uuid('Choose a class'),
  subjectId: z.string().uuid('Choose a subject'),
  termId: z.string().uuid('Choose a term'),
  title: z.string().min(1, 'Title is required').max(200),
  description: z.string().max(2000).optional(),
  objectives: z.string().max(2000).optional(),
});

export const updateSyllabusSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  objectives: z.string().max(2000).nullable().optional(),
});

export const createSyllabusTopicSchema = z.object({
  title: z.string().min(1, 'Title is required').max(200),
  description: z.string().max(2000).optional(),
  plannedStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  plannedEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').optional(),
  sequence: z.number().int().min(1).optional(),
});

export const updateSyllabusTopicSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  description: z.string().max(2000).nullable().optional(),
  plannedStartDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional(),
  plannedEndDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD').nullable().optional(),
});

export const reorderSyllabusTopicsSchema = z.object({
  topicIds: z.array(z.string().uuid()).min(1, 'Provide the topics in their new order'),
});

export const setSyllabusTopicStatusSchema = z.object({
  status: z.enum(SYLLABUS_TOPIC_STATUSES),
});

export const syllabusQuerySchema = z.object({
  classId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  termId: z.string().uuid().optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['title', 'createdAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const syllabusProgressQuerySchema = z.object({
  classId: z.string().uuid().optional(),
  termId: z.string().uuid().optional(),
  academicYearId: z.string().uuid().optional(),
});

export type CreateSyllabusInput = z.infer<typeof createSyllabusSchema>;
export type UpdateSyllabusInput = z.infer<typeof updateSyllabusSchema>;
export type CreateSyllabusTopicInput = z.infer<typeof createSyllabusTopicSchema>;
export type UpdateSyllabusTopicInput = z.infer<typeof updateSyllabusTopicSchema>;
export type ReorderSyllabusTopicsInput = z.infer<typeof reorderSyllabusTopicsSchema>;
export type SetSyllabusTopicStatusInput = z.infer<typeof setSyllabusTopicStatusSchema>;
export type SyllabusQuery = z.infer<typeof syllabusQuerySchema>;
export type SyllabusProgressQuery = z.infer<typeof syllabusProgressQuerySchema>;

export interface PublicSyllabusTopic {
  id: string;
  syllabusId: string;
  title: string;
  description: string | null;
  sequence: number;
  status: SyllabusTopicStatus;
  plannedStartDate: string | null;
  plannedEndDate: string | null;
  completedAt: string | null;
  completedById: string | null;
  completedByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicSyllabusAttachment {
  id: string;
  syllabusId: string;
  title: string;
  description: string | null;
  fileId: string | null;
  fileName: string | null;
  mimeType: string | null;
  sizeBytes: number | null;
  createdAt: string;
  updatedAt: string;
}

/** Completion is always derived from the topics, never stored. */
export interface SyllabusProgress {
  totalTopics: number;
  completedTopics: number;
  inProgressTopics: number;
  percent: number;
}

export interface PublicSyllabus {
  id: string;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  termId: string;
  termName: string;
  academicYearId: string;
  academicYearName: string;
  title: string;
  description: string | null;
  objectives: string | null;
  progress: SyllabusProgress;
  topics: PublicSyllabusTopic[];
  attachments: PublicSyllabusAttachment[];
  createdAt: string;
  updatedAt: string;
}

/** One row of the class/subject progress overview (a class-subject with no syllabus yet is shown with syllabusId null and 0 topics). */
export interface ClassSubjectProgress {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  syllabusId: string | null;
  totalTopics: number;
  completedTopics: number;
  inProgressTopics: number;
  percent: number;
}

// ── Online Tests (Module 10) ──────────────────────────────────────────────

export const QUESTION_TYPES = ['MCQ', 'TRUE_FALSE', 'SHORT'] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];

export const QUESTION_TYPE_LABELS: Record<QuestionType, string> = {
  MCQ: 'Multiple choice',
  TRUE_FALSE: 'True / False',
  SHORT: 'Short answer',
};

export const QUESTION_DIFFICULTIES = ['EASY', 'MEDIUM', 'HARD'] as const;
export type QuestionDifficulty = (typeof QUESTION_DIFFICULTIES)[number];

export const QUESTION_DIFFICULTY_LABELS: Record<QuestionDifficulty, string> = {
  EASY: 'Easy',
  MEDIUM: 'Medium',
  HARD: 'Hard',
};

export const ONLINE_TEST_STATUSES = ['DRAFT', 'SCHEDULED', 'ACTIVE', 'CLOSED'] as const;
export type OnlineTestStatus = (typeof ONLINE_TEST_STATUSES)[number];

export const ONLINE_TEST_STATUS_LABELS: Record<OnlineTestStatus, string> = {
  DRAFT: 'Draft',
  SCHEDULED: 'Scheduled',
  ACTIVE: 'Active',
  CLOSED: 'Closed',
};

export const TEST_ATTEMPT_STATUSES = ['IN_PROGRESS', 'SUBMITTED', 'EXPIRED'] as const;
export type TestAttemptStatus = (typeof TEST_ATTEMPT_STATUSES)[number];

export const TEST_ATTEMPT_STATUS_LABELS: Record<TestAttemptStatus, string> = {
  IN_PROGRESS: 'In progress',
  SUBMITTED: 'Submitted',
  EXPIRED: 'Expired (auto-submitted)',
};

export const ATTEMPT_SUBMIT_KINDS = ['MANUAL', 'AUTO'] as const;
export type AttemptSubmitKind = (typeof ATTEMPT_SUBMIT_KINDS)[number];

/** Roles that may create/edit questions and tests (matrix §12: Full for staff admins, Partial for teachers on their own subjects). */
export const ONLINE_TEST_MANAGERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'TEACHER'];
/** Roles that may read tests and reports (Accountant has no access). */
export const ONLINE_TEST_READERS: Role[] = ['SUPER_ADMIN', 'ADMIN', 'TEACHER', 'STUDENT', 'PARENT'];

export const createOnlineQuestionSchema = z.object({
  subjectId: z.string().uuid('Choose a subject'),
  classId: z.string().uuid('Choose a class'),
  type: z.enum(QUESTION_TYPES),
  prompt: z.string().min(1, 'Question text is required').max(5000),
  options: z.array(z.string().min(1).max(500)).max(6).optional(),
  /** MCQ: the correct option text. TRUE_FALSE: "True" | "False". SHORT: the expected answer (marking guide). Validated per type in the service. */
  correctAnswer: z.unknown(),
  marks: z.number().int().min(1).max(100).default(1),
  difficulty: z.enum(QUESTION_DIFFICULTIES).default('MEDIUM'),
  topic: z.string().max(200).optional(),
});

export const updateOnlineQuestionSchema = z.object({
  prompt: z.string().min(1).max(5000).optional(),
  options: z.array(z.string().min(1).max(500)).max(6).optional(),
  correctAnswer: z.unknown().optional(),
  marks: z.number().int().min(1).max(100).optional(),
  difficulty: z.enum(QUESTION_DIFFICULTIES).optional(),
  topic: z.string().max(200).nullable().optional(),
});

export const createOnlineTestSchema = z.object({
  title: z.string().min(1, 'Title is required').max(200),
  instructions: z.string().max(5000).optional(),
  classId: z.string().uuid('Choose a class'),
  subjectId: z.string().uuid('Choose a subject'),
  termId: z.string().uuid().optional(),
  durationMinutes: z.number().int().min(1).max(480),
  /** ISO date-time strings; the service validates real dates and opensAt < closesAt. */
  opensAt: z.string().min(1, 'Opening time is required'),
  closesAt: z.string().min(1, 'Closing time is required'),
  shuffleQuestions: z.boolean().default(false),
});

export const updateOnlineTestSchema = z.object({
  title: z.string().min(1).max(200).optional(),
  instructions: z.string().max(5000).nullable().optional(),
  durationMinutes: z.number().int().min(1).max(480).optional(),
  opensAt: z.string().min(1).optional(),
  closesAt: z.string().min(1).optional(),
  shuffleQuestions: z.boolean().optional(),
});

export const setOnlineTestQuestionsSchema = z.object({
  questionIds: z.array(z.string().uuid()).min(1, 'A test needs at least one question'),
});

export const saveTestAnswerSchema = z.object({
  questionId: z.string().uuid(),
  /** MCQ: the selected option text. TRUE_FALSE: "True" | "False". SHORT: free text (empty string clears). */
  answer: z.unknown(),
});

export const markTestAnswerSchema = z.object({
  marksAwarded: z.number().int().min(0),
  isCorrect: z.boolean().optional(),
});

export const onlineQuestionQuerySchema = z.object({
  classId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  type: z.enum(QUESTION_TYPES).optional(),
  difficulty: z.enum(QUESTION_DIFFICULTIES).optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['prompt', 'createdAt']).default('createdAt'),
  order: z.enum(['asc', 'desc']).default('desc'),
});

export const onlineTestQuerySchema = z.object({
  classId: z.string().uuid().optional(),
  subjectId: z.string().uuid().optional(),
  termId: z.string().uuid().optional(),
  status: z.enum(ONLINE_TEST_STATUSES).optional(),
  search: z.string().max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['title', 'opensAt', 'createdAt']).default('opensAt'),
  order: z.enum(['asc', 'desc']).default('asc'),
});

export const onlineTestAttemptQuerySchema = z.object({
  testId: z.string().uuid().optional(),
  studentId: z.string().uuid().optional(),
  status: z.enum(TEST_ATTEMPT_STATUSES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export const subjectTestReportQuerySchema = z.object({
  subjectId: z.string().uuid('Choose a subject'),
  academicYearId: z.string().uuid().optional(),
  termId: z.string().uuid().optional(),
});

export type CreateOnlineQuestionInput = z.infer<typeof createOnlineQuestionSchema>;
export type UpdateOnlineQuestionInput = z.infer<typeof updateOnlineQuestionSchema>;
export type CreateOnlineTestInput = z.infer<typeof createOnlineTestSchema>;
export type UpdateOnlineTestInput = z.infer<typeof updateOnlineTestSchema>;
export type SetOnlineTestQuestionsInput = z.infer<typeof setOnlineTestQuestionsSchema>;
export type SaveTestAnswerInput = z.infer<typeof saveTestAnswerSchema>;
export type MarkTestAnswerInput = z.infer<typeof markTestAnswerSchema>;
export type OnlineQuestionQuery = z.infer<typeof onlineQuestionQuerySchema>;
export type OnlineTestQuery = z.infer<typeof onlineTestQuerySchema>;
export type OnlineTestAttemptQuery = z.infer<typeof onlineTestAttemptQuerySchema>;
export type SubjectTestReportQuery = z.infer<typeof subjectTestReportQuerySchema>;

/** A bank question — staff view. correctAnswer is NEVER sent to students (the attempt endpoints return a separate shape). */
export interface PublicOnlineQuestion {
  id: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  classId: string;
  className: string;
  type: QuestionType;
  prompt: string;
  options: string[];
  correctAnswer: unknown;
  marks: number;
  difficulty: QuestionDifficulty;
  topic: string | null;
  /** How many non-deleted tests use this question (a question on a published test is frozen). */
  usedInTests: number;
  createdAt: string;
  updatedAt: string;
}

export interface PublicOnlineTestQuestion {
  questionId: string;
  sequence: number;
  type: QuestionType;
  prompt: string;
  marks: number;
  difficulty: QuestionDifficulty;
  topic: string | null;
}

export interface PublicOnlineTestAttemptSummary {
  id: string;
  testId: string;
  testTitle: string;
  studentId: string;
  studentName: string;
  admissionNo: string;
  status: TestAttemptStatus;
  submitKind: AttemptSubmitKind | null;
  score: number;
  maxScore: number;
  percent: number;
  /** SHORT answers still waiting for a teacher to mark them. */
  pendingManualCount: number;
  startedAt: string;
  expiresAt: string;
  submittedAt: string | null;
}

export interface PublicOnlineTest {
  id: string;
  title: string;
  instructions: string | null;
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  academicYearId: string;
  academicYearName: string;
  termId: string | null;
  termName: string | null;
  durationMinutes: number;
  opensAt: string;
  closesAt: string;
  shuffleQuestions: boolean;
  status: OnlineTestStatus;
  /** Stored status adjusted for the current time (SCHEDULED → ACTIVE once the window opens, → CLOSED once it passes). */
  effectiveStatus: OnlineTestStatus;
  isOpenNow: boolean;
  totalMarks: number;
  questionCount: number;
  attemptCount: number;
  pendingManualCount: number;
  questions: PublicOnlineTestQuestion[];
  /** The caller's own attempt, if any (students). */
  myAttempt: PublicOnlineTestAttemptSummary | null;
  createdAt: string;
  updatedAt: string;
}

export interface PublicOnlineTestAnswer {
  questionId: string;
  sequence: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  marks: number;
  /** The student's answer (null when unanswered). */
  answer: unknown;
  /** The correct answer — null while hidden (students see it only after the test closes). */
  correctAnswer: unknown;
  isCorrect: boolean | null;
  marksAwarded: number | null;
  markedByName: string | null;
  markedAt: string | null;
}

export interface PublicOnlineTestAttempt extends PublicOnlineTestAttemptSummary {
  answers: PublicOnlineTestAnswer[];
  /** Whether the caller may see correct answers (test closed, or staff). */
  showCorrectAnswers: boolean;
}

/** One question inside a live attempt (student take view — no correct answers, ever). */
export interface PublicAttemptQuestion {
  questionId: string;
  sequence: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  marks: number;
  difficulty: QuestionDifficulty;
  topic: string | null;
  /** The answer saved so far (null when unanswered). */
  answer: unknown;
}

export interface PublicAttemptTake {
  attemptId: string;
  testId: string;
  testTitle: string;
  durationMinutes: number;
  startedAt: string;
  expiresAt: string;
  remainingSeconds: number;
  questions: PublicAttemptQuestion[];
}

/** Class report for one test: averages, score distribution and a per-student table. */
export interface TestClassReport {
  testId: string;
  testTitle: string;
  totalMarks: number;
  participants: number;
  submitted: number;
  expired: number;
  inProgress: number;
  averageScore: number;
  averagePercent: number;
  highestScore: number;
  lowestScore: number;
  /** Percentage bands: "0–39", "40–59", "60–79", "80–100". */
  distribution: { band: string; count: number }[];
  students: {
    studentId: string;
    studentName: string;
    admissionNo: string;
    status: TestAttemptStatus;
    score: number;
    maxScore: number;
    percent: number;
    submittedAt: string | null;
  }[];
}

/** Item analysis for one question in a test. */
export interface QuestionAnalysis {
  questionId: string;
  sequence: number;
  type: QuestionType;
  prompt: string;
  marks: number;
  answered: number;
  correct: number;
  /** % correct over answered objective questions; null for SHORT (no auto-correct answer). */
  percentCorrect: number | null;
  /** SHORT only: average marks awarded over marked answers. */
  averageMarks: number | null;
  pendingManual: number;
}

export interface TestQuestionReport {
  testId: string;
  testTitle: string;
  questions: QuestionAnalysis[];
  /** Objective questions sorted by % correct ascending — the most-missed first. */
  mostMissed: QuestionAnalysis[];
}

export interface StudentTestSummary {
  studentId: string;
  studentName: string;
  admissionNo: string;
  attempts: {
    testId: string;
    testTitle: string;
    subjectName: string;
    status: TestAttemptStatus;
    score: number;
    maxScore: number;
    percent: number;
    submittedAt: string | null;
  }[];
  averagePercent: number | null;
  totalAttempts: number;
}

export interface SubjectTestReport {
  subjectId: string;
  subjectName: string;
  subjectCode: string;
  tests: number;
  attempts: number;
  averagePercent: number | null;
  byTest: { testId: string; testTitle: string; attempts: number; averagePercent: number | null }[];
}

// ── Dashboard (Module 11) ────────────────────────────────────────────────────

/** One month of the income-vs-expenses chart (calendar year, zero-filled). */
export interface IncomeExpenseMonth {
  /** "YYYY-MM". */
  month: string;
  /** Short label, e.g. "Jan". */
  label: string;
  /** POSTED fee payments received in the month, integer minor units. */
  incomeMinor: number;
  /** APPROVED + PAID expenses dated in the month, integer minor units. */
  expensesMinor: number;
}

/** Income-vs-expenses chart for one calendar year. */
export interface IncomeVsExpensesChart {
  year: number;
  months: IncomeExpenseMonth[];
  totalIncomeMinor: number;
  totalExpensesMinor: number;
}

/** One day of the attendance trend (working days only). */
export interface AttendanceTrendDay {
  date: string;
  present: number;
  absent: number;
  late: number;
  leave: number;
  unmarked: number;
  total: number;
  /** (present + late) / total, 0–100, one decimal. 0 when total is 0. */
  percentage: number;
}

/** One grade band of the results distribution chart. */
export interface ResultsDistributionBand {
  grade: string;
  count: number;
}

/** Grade-band distribution for the latest published exam. */
export interface DashboardResultsDistribution {
  examId: string;
  examName: string;
  examType: string;
  bands: ResultsDistributionBand[];
  averagePercent: number | null;
  passCount: number;
  failCount: number;
  /** Pass mark used for pass/fail (architecture default: 40%). */
  passPercent: number;
}

/** One recent audit-log entry, as shown in the activity feed. */
export interface DashboardActivityItem {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  actorName: string | null;
  createdAt: string;
}

export const DASHBOARD_NOTIFICATION_KINDS = [
  'low-stock',
  'defaulters',
  'leave',
  'expense-approval',
  'expense-payment',
  'payroll',
  'unmarked-attendance',
  'pending-marking',
  'manual-marking',
  'fees-due',
  'upcoming-test',
] as const;
export type DashboardNotificationKind = (typeof DASHBOARD_NOTIFICATION_KINDS)[number];

/** One notification/alert on the dashboard. */
export interface DashboardNotification {
  kind: DashboardNotificationKind;
  title: string;
  detail: string;
  href: string;
  count: number;
}

/** One quick action on the dashboard. */
export interface DashboardQuickAction {
  label: string;
  href: string;
}

/** One of a teacher's classes, as shown on the teacher dashboard. */
export interface DashboardTeacherClass {
  classId: string;
  className: string;
  sectionId: string;
  sectionName: string;
  studentCount: number;
  todayAttendance: TodaySummaryClass | null;
  /** Syllabus completion % across the class's subjects this term, null when no syllabus exists. */
  syllabusProgressPercent: number | null;
  /** OPEN exams in the teacher's subjects with marks still to enter. */
  pendingMarkEntry: {
    examId: string;
    examName: string;
    subjectName: string;
    markedCount: number;
    totalCount: number;
  }[];
}

/** One upcoming / in-progress online test for a student. */
export interface DashboardUpcomingTest {
  testId: string;
  testTitle: string;
  subjectName: string;
  className: string;
  opensAt: string;
  closesAt: string;
  /** null when not started yet. */
  attemptStatus: TestAttemptStatus | null;
  score: number | null;
  maxScore: number | null;
}

/** A student's own figures, as shown on the student dashboard. */
export interface DashboardStudentOverview {
  studentId: string;
  studentName: string;
  admissionNo: string;
  className: string;
  sectionName: string;
  /** Attendance summary for the current month. */
  attendance: AttendanceSummary;
  /** Outstanding fees across all non-void invoices, integer minor units. */
  feesDueMinor: number;
  /** Latest published exam result, null when none exists yet. */
  latestResult: {
    examId: string;
    examName: string;
    percent: number;
    grade: string;
  } | null;
  upcomingTests: DashboardUpcomingTest[];
}

/** One child card, as shown on the parent dashboard. */
export interface DashboardChildCard {
  studentId: string;
  studentName: string;
  admissionNo: string;
  className: string;
  sectionName: string;
  /** Attendance summary for the current month. */
  attendance: AttendanceSummary;
  /** Outstanding fees across all non-void invoices, integer minor units. */
  feesDueMinor: number;
  latestResult: {
    examId: string;
    examName: string;
    percent: number;
    grade: string;
  } | null;
  upcomingTests: DashboardUpcomingTest[];
}

/** Finance highlights, as shown on the accountant dashboard. */
export interface DashboardFinance {
  collectionsTodayMinor: number;
  collectionsMonthMinor: number;
  outstandingMinor: number;
  overdueMinor: number;
  defaulterCount: number;
  expensesMonthMinor: number;
  expensesPendingMinor: number;
  /** Latest payroll run, null when none exists yet. */
  payroll: {
    runId: string;
    month: number;
    year: number;
    status: string;
    netMinor: number;
    paidMinor: number;
    outstandingMinor: number;
    unpaidSlips: number;
  } | null;
}

/**
 * Phase 10 — one row of the "Top performing classes" widget: the class
 * average for the latest published exam. Only classes with published
 * results in that exam appear.
 */
export interface DashboardTopClass {
  classId: string;
  className: string;
  /** Mean % across the class's students in the latest published exam. */
  averagePercent: number;
  passCount: number;
  studentCount: number;
}

/** Phase 10 — one upcoming exam sitting (published date sheet, today or later). */
export interface DashboardUpcomingDateSheetRow {
  examId: string;
  examName: string;
  subjectName: string;
  className: string;
  /** YYYY-MM-DD. */
  date: string;
  startTime: string;
  endTime: string;
  room: string | null;
  invigilatorName: string | null;
}

/** Phase 10 — one recent posted fee payment, for the fee-collection table. */
export interface DashboardRecentPayment {
  paymentId: string;
  studentName: string;
  className: string;
  amountMinor: number;
  method: string;
  paidAt: string;
}

/**
 * Role-aware dashboard summary (GET /api/v1/dashboard/summary).
 *
 * Every figure is derived live from its source module's tables; nothing is
 * cached or denormalised. Fields a role may not see are null — the shape
 * stays the same so the front end renders one dashboard per role:
 * - SUPER_ADMIN / ADMIN: everything (whole school).
 * - ACCOUNTANT: finance totals + finance section; no student/teacher totals,
 *   no results distribution, activity limited to fee entries.
 * - TEACHER: myClasses + own today summaries; totals are null.
 * - STUDENT: myOverview + own today summary; totals, finance and the
 *   results distribution are null (rankings are staff-only).
 * - PARENT: children + children-scoped today summary; totals, finance and
 *   the results distribution are null.
 * Phase 10 widgets (topClasses, upcomingDateSheet, recentPayments) follow
 * the same scoping: staff-only rankings, role-scoped exam sittings,
 * finance-only payment lists.
 */
export interface DashboardSummary {
  /** Today in the school timezone (YYYY-MM-DD). */
  date: string;
  academicYear: { id: string; name: string };
  role: Role;
  totals: {
    students: number | null;
    teachers: number | null;
    /** Classes in the current academic year (admin only). */
    classes: number | null;
    /** Subjects in the school (admin only). */
    subjects: number | null;
    /** POSTED payments received this calendar month. */
    feesCollectedMonthMinor: number | null;
    /** Outstanding balance across all non-void invoices. */
    feesPendingMinor: number | null;
    /** Overdue part of the outstanding balance (admin + accountant). */
    feesOverdueMinor: number | null;
    /** APPROVED + PAID expenses dated this calendar month. */
    expensesMonthMinor: number | null;
    defaulterCount: number | null;
  };
  todayStudentAttendance: TodaySummary | null;
  todayTeacherAttendance: StaffTodaySummary | null;
  /** 12-month income-vs-expenses series for the current calendar year. */
  incomeVsExpenses: IncomeVsExpensesChart | null;
  /** Working-day attendance trend over the requested window (default 30 days). */
  attendanceTrend: AttendanceTrendDay[];
  /** Grade-band distribution for the latest published exam. */
  resultsDistribution: DashboardResultsDistribution | null;
  /** Phase 10 — top classes by average % in the latest published exam (admin + teacher). */
  topClasses: DashboardTopClass[] | null;
  /** Phase 10 — next published exam sittings (today onwards), role-scoped. */
  upcomingDateSheet: DashboardUpcomingDateSheetRow[] | null;
  /** Phase 10 — latest posted fee payments (admin + accountant). */
  recentPayments: DashboardRecentPayment[] | null;
  activity: DashboardActivityItem[];
  notifications: DashboardNotification[];
  quickActions: DashboardQuickAction[];
  myClasses: DashboardTeacherClass[] | null;
  myOverview: DashboardStudentOverview | null;
  children: DashboardChildCard[] | null;
  finance: DashboardFinance | null;
}
