export interface AddTenantUserRequest {
  role: string;
  name: string;
  email: string;
  licenseNo: string;
  specialty: string;
}

export interface DeleteTenantUserRequest {
  userId: string;
}

export interface ChangeTenantUserAccessRequest {
  userId: string;
  reason?: string;
}

export interface ChangeTenantUserAccessResponse {
  readonly userId: string;
  readonly accessState: UserAccessState;
}

export interface ChangePasswordRequest {
  currentPassword: string;
  newPassword: string;
}

export interface ForgotPasswordRequest {
  tenantId: string;
  email: string;
}

export interface GetDoctorSpecialtiesResponse {
  readonly id: string;
  readonly name: string;
}

export interface GetUserMetadataResponse {
  userId: string;
  metadata: { [key: string]: string | number | boolean };
  viewerTourCompletedAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface GetTenantUserEmailInvitesResponse {
  id: string;
  tenantId: string;
  code: string;
  email: string;
  expiresAt: number;
  verifiedAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface InviteTenantUserRequest {
  email: string;
}

export interface LoginRequest {
  tenantId: string;
  email: string;
  password: string;
  turnstileToken?: string;
}

export interface LoginResponse {
  readonly sessionToken: string;
}

export interface ResendTenantInvitationRequest {
  id: string;
}

export interface RegisterTenantUserRequest {
  tenantId: string;
  name: string;
  email: string;
  password: string;
  licenseNo: string;
  specialty: string;
  turnstileToken: string;
  policyAcceptances: PolicyAcceptanceInput[];
  code?: string;
}

export type PolicyKey = 'TERMS_OF_SERVICE' | 'PRIVACY_POLICY';

export interface PolicyAcceptanceInput {
  policyKey: PolicyKey;
  version: string;
}

export interface PolicyDefinition {
  readonly policyKey: PolicyKey;
  readonly version: string;
  readonly title: string;
  readonly url: string;
  readonly effectiveAt: string;
  readonly acceptanceAction: 'AGREE' | 'ACKNOWLEDGE';
  readonly required: boolean;
}

export interface PolicyStatusItem extends PolicyDefinition {
  readonly accepted: boolean;
  readonly acceptedAt?: number;
}

export interface PolicyStatus {
  readonly policies: PolicyStatusItem[];
  readonly acceptanceRequired: boolean;
  readonly enforcementActive: boolean;
}

export interface AcceptPoliciesRequest {
  acceptances: PolicyAcceptanceInput[];
}

export interface RemoveTenantUserEmailInviteRequest {
  id: string;
}

export interface UserResponse {
  readonly id: string;
  readonly tenantId: string;
  readonly role: UserRole;
  readonly accessState: UserAccessState;
  readonly name: string;
  readonly firstName?: string;
  readonly lastName?: string;
  readonly email: string;
  readonly licenseNo: string;
  readonly specialty: string;
  readonly isEmailVerified: boolean;
  readonly isAccountDisabled: boolean;
  readonly isConsentSigned: boolean;
  readonly isAdminCreated: boolean;
  /** Custom role assigned to a USER account ("" or absent = none). */
  readonly customRoleId?: string;
  readonly createdAt: number;
  readonly updatedAt: number;
}

/** Effective permissions of the signed-in user (`GET /v1/user/me/access`). */
export interface UserAccessResponse {
  readonly role: UserRole;
  readonly permissions: string[];
  readonly allModels: boolean;
  readonly modelIds: string[];
  readonly customRole: { readonly id: string; readonly name: string } | null;
}

/** A tenant custom role (`/v1/user/roles`). */
export interface CustomRoleResponse {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly permissions: string[];
  readonly allModels: boolean;
  readonly modelIds: string[];
  readonly memberCount: number;
  readonly createdAt: number;
  readonly updatedAt: number;
}

export interface PermissionCatalogItem {
  readonly id: string;
  readonly baseline: boolean;
}

export interface GetCustomRolesResponse {
  readonly roles: CustomRoleResponse[];
  readonly permissions: PermissionCatalogItem[];
  /** Workspace switches (absent on older gateways). */
  readonly settings?: TenantAccessSettings;
}

/** Workspace access switches, changed by owners and admins. */
export interface TenantAccessSettings {
  /** Every user may upload their own exams (private to them, 30 days). */
  readonly usersCanUpload: boolean;
}

export interface UpsertCustomRoleRequest {
  name: string;
  description: string;
  permissions: string[];
  allModels: boolean;
  modelIds: string[];
}

export interface AssignCustomRoleRequest {
  userId: string;
  customRoleId: string;
}

export interface UpdateTenantUserRequest {
  id: string;
  role: string;
  name: string;
  licenseNo: string;
  specialty: string;
}

/** Viewer onboarding tour state of the authenticated user (unix seconds or null). */
export interface UserViewerTourResponse {
  userId: string;
  viewerTourCompletedAt: number | null;
}

export interface UpdateUserMetadataRequest {
  metadata: { [key: string]: string | number | boolean | null };
}

export interface VerifyEmailRequest {
  tenantId: string;
  email: string;
}

export enum UserRole {
  USER = 'USER',
  ADMIN = 'ADMIN',
  OWNER = 'OWNER',
}

export enum UserAccessState {
  ACTIVE = 'ACTIVE',
  SUSPENDED = 'SUSPENDED',
}
