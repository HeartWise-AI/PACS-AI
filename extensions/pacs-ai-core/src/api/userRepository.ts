import type { AxiosResponse, AxiosError } from 'axios';
import { object } from 'prop-types';
import { APIResponse, Error, ErrorAPIResponse } from './dto';
import { createRegistrationAPIError } from './registrationAPIError';
import { createLoginAPIError } from './loginAPIError';
import Api from '../pacsAPIAxios';
import { getRequestToken } from '../service/pageSession';
import {
  continueWithChangedSession,
  duringPasswordChange,
  leaveAfterPasswordChange,
} from '../service/passwordChangeSession';
import { SESSION_ENDED_ERROR_CODE } from '../service/requestSession';
import {
  AddTenantUserRequest,
  AcceptPoliciesRequest,
  AssignCustomRoleRequest,
  CustomRoleResponse,
  GetCustomRolesResponse,
  TenantAccessSettings,
  UpsertCustomRoleRequest,
  UserAccessResponse,
  ChangeTenantUserAccessRequest,
  ChangeTenantUserAccessResponse,
  ChangePasswordRequest,
  DeleteTenantUserRequest,
  ForgotPasswordRequest,
  GetDoctorSpecialtiesResponse,
  PolicyDefinition,
  PolicyStatus,
  GetTenantUserEmailInvitesResponse,
  GetUserMetadataResponse,
  UserViewerTourResponse,
  InviteTenantUserRequest,
  LoginRequest,
  LoginResponse,
  RegisterTenantUserRequest,
  RemoveTenantUserEmailInviteRequest,
  ResendTenantInvitationRequest,
  UpdateTenantUserRequest,
  UpdateUserMetadataRequest,
  UserResponse,
  VerifyEmailRequest,
} from './userDTO';

function unwrap<T>(promise: Promise<AxiosResponse<APIResponse<T>>>): Promise<APIResponse<T>> {
  return promise
    .then(response => response.data)
    .catch((error: AxiosError<ErrorAPIResponse>) => {
      const { response } = error;
      throw response?.data !== undefined ? response.data : object;
    });
}

/** The error code of a password change that failed before its request was sent. */
export const PASSWORD_CHANGE_NOT_SENT = 'PASSWORD_CHANGE_NOT_SENT';

/** Longer than any answer takes: a session refused during the change must not stay open. */
const PASSWORD_CHANGE_TIMEOUT_MS = 60_000;
/** The API's own texts (UserCommandController). */
const SESSION_OVER_MESSAGE = 'Unauthorized access.';
const PASSWORD_CHANGED_MESSAGE = 'Your password was changed. Please sign in again.';

const userRepository = {
  /** Effective permissions and model access of the signed-in user. */
  async GetMyAccess(): Promise<APIResponse<UserAccessResponse>> {
    return unwrap(Api().get(`/v1/user/me/access`));
  },
  /** Custom roles of the tenant plus the permission catalog. */
  async GetCustomRoles(): Promise<APIResponse<GetCustomRolesResponse>> {
    return unwrap(Api().get(`/v1/user/roles`));
  },
  async CreateCustomRole(
    request: UpsertCustomRoleRequest
  ): Promise<APIResponse<CustomRoleResponse>> {
    return unwrap(Api().post(`/v1/user/roles`, request));
  },
  async UpdateCustomRole(
    roleId: string,
    request: UpsertCustomRoleRequest
  ): Promise<APIResponse<CustomRoleResponse>> {
    return unwrap(Api().put(`/v1/user/roles/${encodeURIComponent(roleId)}`, request));
  },
  async DeleteCustomRole(roleId: string): Promise<APIResponse<void>> {
    return unwrap(Api().delete(`/v1/user/roles/${encodeURIComponent(roleId)}`));
  },
  /** Changes the workspace access switches (owners and admins). */
  async UpdateAccessSettings(
    settings: TenantAccessSettings
  ): Promise<APIResponse<TenantAccessSettings>> {
    return unwrap(Api().put(`/v1/user/access-settings`, settings));
  },
  /** Assigns (or clears with "") the custom role of a USER account. */
  async AssignCustomRole(request: AssignCustomRoleRequest): Promise<APIResponse<void>> {
    return unwrap(
      Api().put(`/v1/user/${encodeURIComponent(request.userId)}/custom-role`, {
        customRoleId: request.customRoleId,
      })
    );
  },
  /**
   * Add tenant user
   *
   * @param   {AddTenantUserRequest<APIResponse><void>}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async AddTenantUser(request: AddTenantUserRequest): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/user/add`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Delete tenant user
   *
   * @param   {DeleteTenantUserRequest<APIResponse><void>}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async DeleteTenantUser(request: DeleteTenantUserRequest): Promise<APIResponse<void>> {
    return Api()
      .delete(`/v1/user/${request.userId}/remove`)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Suspend a tenant user's access and revoke their active sessions.
   */
  async SuspendTenantUser(
    request: ChangeTenantUserAccessRequest
  ): Promise<APIResponse<ChangeTenantUserAccessResponse>> {
    return Api()
      .post(`/v1/user/${encodeURIComponent(request.userId)}/suspend`, {
        reason: request.reason,
      })
      .then((response: AxiosResponse<APIResponse<ChangeTenantUserAccessResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Reactivate a tenant user's access.
   */
  async ReactivateTenantUser(
    request: ChangeTenantUserAccessRequest
  ): Promise<APIResponse<ChangeTenantUserAccessResponse>> {
    return Api()
      .post(`/v1/user/${encodeURIComponent(request.userId)}/reactivate`, {
        reason: request.reason,
      })
      .then((response: AxiosResponse<APIResponse<ChangeTenantUserAccessResponse>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Forgot password
   *
   * @param   {ForgotPasswordRequest<APIResponse><void>}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async ForgotPassword(request: ForgotPasswordRequest): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/iam/forgot-password`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Send tenant user email verification
   *
   * @param   {VerifyEmailRequest<APIResponse><void>}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async VerifyEmail(request: VerifyEmailRequest): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/iam/verify-email`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get all tenant users
   *
   * @return  {Promise<APIResponse><UserResponse>[]}
   */
  async GetAllTenantUsers(): Promise<APIResponse<UserResponse[]>> {
    return Api()
      .get(`/v1/user/all`)
      .then((response: AxiosResponse<APIResponse<UserResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get doctor specialties
   *
   * @return  {Promise<APIResponse><GetDoctorSpecialtiesResponse>[]}
   */
  async GetDoctorSpecialties(): Promise<APIResponse<GetDoctorSpecialtiesResponse[]>> {
    return Api()
      .get(`/v1/user/specialties`)
      .then((response: AxiosResponse<APIResponse<GetDoctorSpecialtiesResponse[]>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /** Get the authoritative policy versions required for public registration. */
  async GetRegistrationPolicies(tenantId: string): Promise<APIResponse<PolicyDefinition[]>> {
    return Api()
      .get(`/v1/user/policies/registration`, { params: { tenantId } })
      .then((response: AxiosResponse<APIResponse<PolicyDefinition[]>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /** Get the signed-in user's acceptance state for the current policy versions. */
  async GetPolicyStatus(): Promise<APIResponse<PolicyStatus>> {
    return Api()
      .get(`/v1/user/policies/status`)
      .then((response: AxiosResponse<APIResponse<PolicyStatus>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /** Record the signed-in user's acceptance of every current required policy. */
  async AcceptPolicies(request: AcceptPoliciesRequest): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/user/policies/accept`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Invite tenant user
   *
   * @param   {InviteTenantUserRequest<APIResponse><object>}  request
   *
   * @return  {Promise<APIResponse><object>}
   */
  async InviteTenantUser(request: InviteTenantUserRequest): Promise<APIResponse<object>> {
    return Api()
      .post(`/v1/user/invite`, request)
      .then((response: AxiosResponse<APIResponse<object>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * User login
   *
   * @param   {LoginRequest<APIResponse><LoginResponse>}  request
   *
   * @return  {Promise<APIResponse><LoginResponse>}
   */
  async Login(request: LoginRequest): Promise<APIResponse<LoginResponse>> {
    return Api()
      .post(`/v1/iam/login`, request)
      .then((response: AxiosResponse<APIResponse<LoginResponse>>) => {
        const { data } = response;

        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        throw createLoginAPIError(error);
      });
  },
  /**
   * Get current user info
   *
   * @return  {Promise<APIResponse><UserResponse>}
   */
  async GetCurrentUser(): Promise<APIResponse<UserResponse>> {
    return Api()
      .get(`/v1/user/me`)
      .then((response: AxiosResponse<APIResponse<UserResponse>>) => {
        const { data } = response;

        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        const body = response?.data;
        // The status tells a refused session from an outage; null when nothing answered.
        throw { ...(typeof body === 'object' ? body : {}), status: response?.status ?? null };
      });
  },
  /**
   * Get tenant user email invites
   *
   * @return  {Promise<APIResponse><GetTenantUserEmailInvitesResponse[]>}
   */
  async GetTenantUserEmailInvites(): Promise<APIResponse<GetTenantUserEmailInvitesResponse[]>> {
    return Api()
      .get(`/v1/user/invites`)
      .then((response: AxiosResponse<APIResponse<GetTenantUserEmailInvitesResponse[]>>) => {
        const { data } = response;

        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get user metadata
   *
   * @return  {Promise<APIResponse><GetUserMetadataResponse>}
   */
  async GetUserMetadata(): Promise<APIResponse<GetUserMetadataResponse>> {
    return Api()
      .get(`/v1/user/metadata`)
      .then((response: AxiosResponse<APIResponse<GetUserMetadataResponse>>) => {
        const { data } = response;

        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Get the authenticated user's viewer onboarding tour state
   *
   * @return  {Promise<APIResponse><UserViewerTourResponse>}
   */
  async GetViewerTour(): Promise<APIResponse<UserViewerTourResponse>> {
    return Api()
      .get(`/v1/user/viewer-tour`)
      .then((response: AxiosResponse<APIResponse<UserViewerTourResponse>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Record that the authenticated user completed or skipped the viewer tour
   *
   * @return  {Promise<APIResponse><UserViewerTourResponse>}
   */
  async CompleteViewerTour(): Promise<APIResponse<UserViewerTourResponse>> {
    return Api()
      .put(`/v1/user/viewer-tour/complete`)
      .then((response: AxiosResponse<APIResponse<UserViewerTourResponse>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Clear the authenticated user's viewer tour completion so it shows again
   *
   * @return  {Promise<APIResponse><UserViewerTourResponse>}
   */
  async ResetViewerTour(): Promise<APIResponse<UserViewerTourResponse>> {
    return Api()
      .post(`/v1/user/viewer-tour/reset`)
      .then((response: AxiosResponse<APIResponse<UserViewerTourResponse>>) => response.data)
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Reset tutorial
   *
   * @return  {Promise<APIResponse><void>}
   */
  async ResetTutorial(): Promise<APIResponse<void>> {
    return Api()
      .post(`/v1/user/tutorial/reset`)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Register tenant user
   *
   * @param   {RegisterTenantUserRequest<APIResponse><object>}  request
   *
   * @return  {Promise<APIResponse><object>}
   */
  async RegisterTenantUser(request: RegisterTenantUserRequest): Promise<APIResponse<object>> {
    return Api()
      .post(`/v1/user/register`, request)
      .then((response: AxiosResponse<APIResponse<object>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        throw createRegistrationAPIError(error);
      });
  },
  /**
   * Resend tenant invitation
   *
   * @param   {ResendTenantInvitationRequest<APIResponse><object>}  request
   *
   * @return  {Promise<APIResponse><object>}
   */
  async ResendTenantInvitation(
    request: ResendTenantInvitationRequest
  ): Promise<APIResponse<object>> {
    return Api()
      .post(`/v1/user/invite/resend`, request)
      .then((response: AxiosResponse<APIResponse<object>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Remove tenant user email invite
   *
   * @param   {RemoveTenantUserEmailInviteRequest<APIResponse><object>}  request
   *
   * @return  {Promise<APIResponse><object>}
   */
  async RemoveTenantUserEmailInvite(
    request: RemoveTenantUserEmailInviteRequest
  ): Promise<APIResponse<object>> {
    return Api()
      .delete(`/v1/user/invite/${request.id}/remove`)
      .then((response: AxiosResponse<APIResponse<object>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Update user password
   *
   * @param   {ChangePasswordRequest<APIResponse><>>>}  request
   *
   * @return  {Promise<APIResponse><>>>}
   */
  async UpdatePassword(request: ChangePasswordRequest): Promise<APIResponse<object>> {
    let sentToken: string | null | undefined;
    try {
      // Throws when the storage is blocked.
      localStorage.getItem('sessionToken');
      // The client sends with this token or not at all.
      sentToken = getRequestToken();
    } catch (error) {
      void error;
      // Blocked storage: nothing was sent, so the password is certainly unchanged.
      throw { success: false, message: '', errorCode: PASSWORD_CHANGE_NOT_SENT };
    }
    if (!sentToken) {
      // The passwords are not sent without a session.
      throw {
        success: false,
        message: SESSION_OVER_MESSAGE,
        errorCode: Error.UNAUTHORIZED_ACCESS,
        status: 401,
      };
    }
    return duringPasswordChange(async () => {
      let data: APIResponse<{ sessionToken?: string }>;
      try {
        ({ data } = await Api().put(`/v1/user/password/update`, request, {
          timeout: PASSWORD_CHANGE_TIMEOUT_MS,
        }));
      } catch (error) {
        // The status and the wait: a 403 is a wrong current password, not the end of the session.
        const failure = createLoginAPIError(error);
        if (failure.status === 401 && failure.message === PASSWORD_CHANGED_MESSAGE) {
          leaveAfterPasswordChange(sentToken);
        }
        throw failure;
      }
      if (!continueWithChangedSession(sentToken, data?.data?.sessionToken)) {
        throw {
          success: false,
          message: PASSWORD_CHANGED_MESSAGE,
          errorCode: SESSION_ENDED_ERROR_CODE,
          status: 401,
        };
      }
      return data;
    });
  },
  /**
   * Update tenant user
   *
   * @param   {UpdateTenantUserRequest<APIResponse><void>}  request
   *
   * @return  {Promise<APIResponse><void>}
   */
  async UpdateTenantUser(request: UpdateTenantUserRequest): Promise<APIResponse<void>> {
    return Api()
      .put(`/v1/user/update`, request)
      .then((response: AxiosResponse<APIResponse<void>>) => {
        const { data } = response;
        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
  /**
   * Update user metadata
   *
   * @param   {UpdateUserMetadataRequest<APIResponse><object>}  request
   *
   * @return  {Promise<APIResponse><object>}
   */
  async UpdateUserMetadata(request: UpdateUserMetadataRequest): Promise<APIResponse<object>> {
    return Api()
      .put(`/v1/user/metadata/update`, request)
      .then((response: AxiosResponse<APIResponse<object>>) => {
        const { data } = response;

        return data;
      })
      .catch((error: AxiosError<ErrorAPIResponse>) => {
        const { response } = error;
        throw response?.data !== undefined ? response.data : object;
      });
  },
};

export default userRepository;
