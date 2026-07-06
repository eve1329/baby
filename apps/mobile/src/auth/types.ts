import type {
  AcceptPairingInvitationResponse,
  ActivePairingSummary,
  AuthCredentialsRequest,
  AuthPlatform,
  AuthSessionState,
  AuthSuccessResponse,
  CreatePairingInvitationResponse,
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReminderEventSummary,
  LocationReverseGeocodeResponse,
  LocationStreamEvent,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  PairingActiveResponse,
  PairingInvitationListResponse,
  PairingInvitationSummary,
  SharingStateResponse,
  SharingStatus,
  UploadLocationSampleRequest,
  UploadLocationSampleResponse,
} from '@baby/shared';

export type {
  AcceptPairingInvitationResponse,
  ActivePairingSummary,
  AuthPlatform,
  AuthSessionState,
  AuthSuccessResponse,
  CreatePairingInvitationResponse,
  LocationPlaceSummary,
  LocationPointSummary,
  LocationReminderEventSummary,
  LocationReverseGeocodeResponse,
  LocationStreamEvent,
  PartnerLatestLocationResponse,
  PartnerLocationHistoryResponse,
  PairingActiveResponse,
  PairingInvitationListResponse,
  PairingInvitationSummary,
  SharingStateResponse,
  SharingStatus,
  UploadLocationSampleRequest,
  UploadLocationSampleResponse,
};

export type AuthCredentialsInput = AuthCredentialsRequest;

export type LocationPlacesResponse = {
  places: LocationPlaceSummary[];
};

export type LocationReminderEventsResponse = {
  events: LocationReminderEventSummary[];
};
