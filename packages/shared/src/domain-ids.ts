import { isUuid } from "./ids.js";

export type BrandedId<T extends string> = string & { readonly __brand: T };

export type CustomerId = BrandedId<"CustomerId">;
export type CustomerLinkId = BrandedId<"CustomerLinkId">;
export type ShopId = BrandedId<"ShopId">;
export type TenantId = BrandedId<"TenantId">;
export type ApplicationId = BrandedId<"ApplicationId">;
export type RequirementId = BrandedId<"RequirementId">;
export type DocumentId = BrandedId<"DocumentId">;
export type DocumentVersionId = BrandedId<"DocumentVersionId">;
export type ProfileVersionId = BrandedId<"ProfileVersionId">;
export type AccessGrantId = BrandedId<"AccessGrantId">;
export type QrUploadSessionId = BrandedId<"QrUploadSessionId">;
export type RequirementSetId = BrandedId<"RequirementSetId">;
export type GapReportId = BrandedId<"GapReportId">;
export type DocumentRequestId = BrandedId<"DocumentRequestId">;
export type DocumentRequestItemId = BrandedId<"DocumentRequestItemId">;
export type UploadTokenId = BrandedId<"UploadTokenId">;
export type DeletionRequestId = BrandedId<"DeletionRequestId">;
export type DeletionJobId = BrandedId<"DeletionJobId">;

function asBrandedId<T extends string>(value: string, label: string): BrandedId<T> {
  if (!isUuid(value)) {
    throw new Error(`${label} must be a UUID.`);
  }

  return value as BrandedId<T>;
}

export const asCustomerId = (value: string): CustomerId => asBrandedId(value, "Customer ID");
export const asCustomerLinkId = (value: string): CustomerLinkId =>
  asBrandedId(value, "Customer link ID");
export const asShopId = (value: string): ShopId => asBrandedId(value, "Shop ID");
export const asTenantId = (value: string): TenantId => asBrandedId(value, "Tenant ID");
export const asApplicationId = (value: string): ApplicationId =>
  asBrandedId(value, "Application ID");
export const asRequirementId = (value: string): RequirementId =>
  asBrandedId(value, "Requirement ID");
export const asDocumentId = (value: string): DocumentId => asBrandedId(value, "Document ID");
export const asDocumentVersionId = (value: string): DocumentVersionId =>
  asBrandedId(value, "Document version ID");
export const asProfileVersionId = (value: string): ProfileVersionId =>
  asBrandedId(value, "Profile version ID");
export const asAccessGrantId = (value: string): AccessGrantId =>
  asBrandedId(value, "Access grant ID");
export const asQrUploadSessionId = (value: string): QrUploadSessionId =>
  asBrandedId(value, "QR upload session ID");
export const asRequirementSetId = (value: string): RequirementSetId =>
  asBrandedId(value, "Requirement set ID");
export const asGapReportId = (value: string): GapReportId => asBrandedId(value, "Gap report ID");
export const asDocumentRequestId = (value: string): DocumentRequestId =>
  asBrandedId(value, "Document request ID");
export const asDocumentRequestItemId = (value: string): DocumentRequestItemId =>
  asBrandedId(value, "Document request item ID");
export const asUploadTokenId = (value: string): UploadTokenId =>
  asBrandedId(value, "Upload token ID");
export const asDeletionRequestId = (value: string): DeletionRequestId =>
  asBrandedId(value, "Deletion request ID");
export const asDeletionJobId = (value: string): DeletionJobId =>
  asBrandedId(value, "Deletion job ID");
