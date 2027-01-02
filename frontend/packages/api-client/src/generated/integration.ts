// GENERATED from contracts/openapi/public/integration.json by packages/api-client/openapi/codegen.mjs. Do not edit.
export interface paths {
    "/v1/integration/applications": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Applications */
        get: operations["list_applications_v1_integration_applications_get"];
        put?: never;
        /** Register Application */
        post: operations["register_application_v1_integration_applications_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/applications/{application_id}:transition": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Transition Application */
        post: operations["transition_application_v1_integration_applications__application_id__transition_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/connectors": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Connectors */
        get: operations["list_connectors_v1_integration_connectors_get"];
        put?: never;
        /** Register Connector */
        post: operations["register_connector_v1_integration_connectors_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/connectors/{connector_id}": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Read Connector */
        get: operations["read_connector_v1_integration_connectors__connector_id__get"];
        put?: never;
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/connectors/{connector_id}/credential": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        /** Put Credential */
        put: operations["put_credential_v1_integration_connectors__connector_id__credential_put"];
        post?: never;
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/connectors/{connector_id}/mapping-releases": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Releases */
        get: operations["list_releases_v1_integration_connectors__connector_id__mapping_releases_get"];
        put?: never;
        /** Create Release */
        post: operations["create_release_v1_integration_connectors__connector_id__mapping_releases_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/connectors/{connector_id}:quarantine": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Quarantine */
        post: operations["quarantine_v1_integration_connectors__connector_id__quarantine_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/connectors/{connector_id}:release": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Release */
        post: operations["release_v1_integration_connectors__connector_id__release_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/mapping-releases/{release_id}:activate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /**
         * Activate
         * @description Activation and rollback alike: an approval bound to this exact release content.
         */
        post: operations["activate_v1_integration_mapping_releases__release_id__activate_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/mapping-releases/{release_id}:simulate": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Simulate */
        post: operations["simulate_v1_integration_mapping_releases__release_id__simulate_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/oauth-clients": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Oauth Clients */
        get: operations["list_oauth_clients_v1_integration_oauth_clients_get"];
        put?: never;
        /** Register Oauth Client */
        post: operations["register_oauth_client_v1_integration_oauth_clients_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/oauth-clients/{client_id}/approval": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** Get Oauth Client Approval */
        get: operations["get_oauth_client_approval_v1_integration_oauth_clients__client_id__approval_get"];
        put?: never;
        /** Submit Oauth Client Approval */
        post: operations["submit_oauth_client_approval_v1_integration_oauth_clients__client_id__approval_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/oauth-clients/{client_id}:retire": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Retire Oauth Client */
        post: operations["retire_oauth_client_v1_integration_oauth_clients__client_id__retire_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/routes": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Routes */
        get: operations["list_routes_v1_integration_routes_get"];
        put?: never;
        /** Add Route */
        post: operations["add_route_v1_integration_routes_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/routes:resolve": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Resolve Route */
        post: operations["resolve_route_v1_integration_routes_resolve_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/sandbox-identities": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        /** List Sandbox Identities */
        get: operations["list_sandbox_identities_v1_integration_sandbox_identities_get"];
        put?: never;
        /** Create Sandbox Identities */
        post: operations["create_sandbox_identities_v1_integration_sandbox_identities_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
    "/v1/integration/sandbox-identities/{principal_id}:retire": {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        get?: never;
        put?: never;
        /** Retire Sandbox Identity */
        post: operations["retire_sandbox_identity_v1_integration_sandbox_identities__principal_id__retire_post"];
        delete?: never;
        options?: never;
        head?: never;
        patch?: never;
        trace?: never;
    };
}
export type webhooks = Record<string, never>;
export interface components {
    schemas: {
        /** AppBody */
        AppBody: {
            /** Credential Justification */
            credential_justification?: string | null;
            /** @default private_key_jwt */
            credential_profile: components["schemas"]["CredentialProfile"];
            environment: components["schemas"]["Environment"];
            /**
             * Evidence Floor
             * @default 1
             */
            evidence_floor: number;
            /** Name */
            name: string;
            /** Owner Principal Id */
            owner_principal_id?: string | null;
            /** Pep Client Id */
            pep_client_id?: string | null;
            /** Pep Context Fields */
            pep_context_fields?: string[];
            /** Pep Obligations */
            pep_obligations?: string[];
            /** Protocols */
            protocols: components["schemas"]["Protocol"][];
            /** Redirect Uris */
            redirect_uris?: string[];
            /** Resource Ids */
            resource_ids?: string[];
            /**
             * Risk Floor
             * @default 1
             */
            risk_floor: number;
        };
        /**
         * AppStatus
         * @enum {string}
         */
        AppStatus: "DRAFT" | "TESTING" | "ACTIVE" | "SUSPENDED" | "RETIRED";
        /**
         * ApprovalEvidenceIn
         * @description What a company shows to have an app approved for production (CR-214 step C6; contract C6).
         */
        ApprovalEvidenceIn: {
            /** Contract Reference */
            contract_reference: string;
            /**
             * Contract Signed Date
             * Format: date
             */
            contract_signed_date: string;
            domain_proof: components["schemas"]["DomainProofIn"];
            /** Dpa Reference */
            dpa_reference?: string | null;
            /** Dpa Signed */
            dpa_signed: boolean;
            /** Incident Contact Email */
            incident_contact_email: string;
            /** Incident Contact Phone */
            incident_contact_phone: string;
            /** Privacy Notice Url */
            privacy_notice_url: string;
            /** Security Contact Email */
            security_contact_email: string;
        };
        /**
         * AuthProfile
         * @enum {string}
         */
        AuthProfile: "OAUTH_CLIENT" | "MTLS" | "WORKLOAD_IDENTITY" | "SECRET";
        /**
         * Capability
         * @enum {string}
         */
        Capability: "AUTHN" | "PROVISIONING" | "GROUPS" | "HR_LIFECYCLE" | "SIGNALS" | "WEBHOOK" | "DIRECTORY_LOOKUP";
        /** ConnectorBody */
        ConnectorBody: {
            /** @default OAUTH_CLIENT */
            auth_profile: components["schemas"]["AuthProfile"];
            /** Capabilities */
            capabilities: components["schemas"]["Capability"][];
            connector_type: components["schemas"]["ConnectorType"];
            /** @default FAIL_CLOSED_HIGH_RISK */
            disable_behavior: components["schemas"]["DisableBehavior"];
            /** Display Name */
            display_name: string;
            /** Freshness Minutes */
            freshness_minutes?: number | null;
            /** Owner Principal Id */
            owner_principal_id?: string | null;
            /** Source Of Truth Scope */
            source_of_truth_scope?: string[];
            /** Source Ref */
            source_ref?: string | null;
        };
        /**
         * ConnectorType
         * @enum {string}
         */
        ConnectorType: "OIDC_IDP" | "SAML_IDP" | "SCIM" | "HRIS" | "SIGNALS" | "WEBHOOK" | "DIRECTORY";
        /** CredentialBody */
        CredentialBody: {
            /** Not After */
            not_after?: string | null;
            /**
             * Overlap Hours
             * @default 24
             */
            overlap_hours: number;
            /** Secret */
            secret: string;
        };
        /**
         * CredentialProfile
         * @enum {string}
         */
        CredentialProfile: "private_key_jwt" | "mtls" | "workload_identity" | "secret_exception";
        /**
         * DisableBehavior
         * @enum {string}
         */
        DisableBehavior: "FAIL_CLOSED_HIGH_RISK" | "SUSPEND_DEPENDENTS";
        /** DomainProofIn */
        DomainProofIn: {
            /**
             * Method
             * @constant
             */
            method: "MANUAL";
            /** Reference */
            reference: string;
        };
        /**
         * Environment
         * @enum {string}
         */
        Environment: "DEV" | "TEST" | "STAGE" | "PROD";
        /** HTTPValidationError */
        HTTPValidationError: {
            /** Detail */
            detail?: components["schemas"]["ValidationError"][];
        };
        /** MappingBody */
        MappingBody: {
            /** Rules */
            rules: {
                [key: string]: unknown;
            }[];
        };
        /**
         * OAuthClientBody
         * @description `purpose` SIGN_IN (default): a client people sign in through (redirect addresses required). DECISIONS: the machine client an application uses to
         *     ask the decision API (a signed key, no redirect address, no scopes to choose). BUILD_PIPELINE: the machine client a build pipeline uses to register
         *     builds (the same shape, its own scope). A client people sign in through cannot get a machine token.
         */
        OAuthClientBody: {
            /** Claim Purposes */
            claim_purposes?: {
                [key: string]: string;
            };
            /**
             * Client Type
             * @enum {string}
             */
            client_type: "PUBLIC" | "CONFIDENTIAL";
            /** Jwks */
            jwks?: {
                [key: string]: unknown;
            } | null;
            /** Name */
            name: string;
            /** Post Logout Redirect Uris */
            post_logout_redirect_uris?: string[];
            /**
             * Purpose
             * @default SIGN_IN
             * @enum {string}
             */
            purpose: "SIGN_IN" | "DECISIONS" | "BUILD_PIPELINE";
            /** Redirect Uris */
            redirect_uris?: string[];
            /** Scopes */
            scopes?: string[];
        };
        /**
         * Protocol
         * @enum {string}
         */
        Protocol: "OIDC" | "SAML" | "SCIM" | "AUTHZEN" | "WEBHOOK" | "API" | "MCP" | "OTHER";
        /** QuarantineBody */
        QuarantineBody: {
            /** Reason Code */
            reason_code: string;
        };
        /**
         * RouteKind
         * @enum {string}
         */
        RouteKind: "APPLICATION" | "DOMAIN";
        /** SandboxIdentitiesBody */
        SandboxIdentitiesBody: {
            /**
             * Count
             * @default 1
             */
            count: number;
            /**
             * Days
             * @default 14
             */
            days: number;
            /**
             * Prefix
             * @default test
             */
            prefix: string;
        };
        /** SimulateBody */
        SimulateBody: {
            /** Records */
            records: {
                [key: string]: unknown;
            }[];
        };
        /** Transition */
        Transition: {
            status: components["schemas"]["AppStatus"];
        };
        /** ValidationError */
        ValidationError: {
            /** Context */
            ctx?: Record<string, never>;
            /** Input */
            input?: unknown;
            /** Location */
            loc: (string | number)[];
            /** Message */
            msg: string;
            /** Error Type */
            type: string;
        };
        /** ReleaseBody */
        zid_platform__modules__integration__api__integration__ReleaseBody: {
            /** Approval Request Id */
            approval_request_id: string;
        };
        /** ResolveBody */
        zid_platform__modules__integration__api__integration__ResolveBody: {
            /** Application Id */
            application_id?: string | null;
            /** Login Domain */
            login_domain?: string | null;
        };
        /** RouteBody */
        zid_platform__modules__integration__api__integration__RouteBody: {
            /** Connection Ref */
            connection_ref: string;
            kind: components["schemas"]["RouteKind"];
            /** Match */
            match: string;
        };
    };
    responses: never;
    parameters: never;
    requestBodies: never;
    headers: never;
    pathItems: never;
}
export type $defs = Record<string, never>;
export interface operations {
    list_applications_v1_integration_applications_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    register_application_v1_integration_applications_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["AppBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    transition_application_v1_integration_applications__application_id__transition_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                application_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["Transition"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_connectors_v1_integration_connectors_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    register_connector_v1_integration_connectors_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ConnectorBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    read_connector_v1_integration_connectors__connector_id__get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                connector_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    put_credential_v1_integration_connectors__connector_id__credential_put: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                connector_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["CredentialBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_releases_v1_integration_connectors__connector_id__mapping_releases_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                connector_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    create_release_v1_integration_connectors__connector_id__mapping_releases_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                connector_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["MappingBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    quarantine_v1_integration_connectors__connector_id__quarantine_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                connector_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["QuarantineBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    release_v1_integration_connectors__connector_id__release_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                connector_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["zid_platform__modules__integration__api__integration__ReleaseBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    activate_v1_integration_mapping_releases__release_id__activate_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                release_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["zid_platform__modules__integration__api__integration__ReleaseBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    simulate_v1_integration_mapping_releases__release_id__simulate_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                release_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SimulateBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_oauth_clients_v1_integration_oauth_clients_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    register_oauth_client_v1_integration_oauth_clients_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["OAuthClientBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    get_oauth_client_approval_v1_integration_oauth_clients__client_id__approval_get: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                client_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    submit_oauth_client_approval_v1_integration_oauth_clients__client_id__approval_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                client_id: string;
            };
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["ApprovalEvidenceIn"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    retire_oauth_client_v1_integration_oauth_clients__client_id__retire_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                client_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_routes_v1_integration_routes_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    add_route_v1_integration_routes_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["zid_platform__modules__integration__api__integration__RouteBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    resolve_route_v1_integration_routes_resolve_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["zid_platform__modules__integration__api__integration__ResolveBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    list_sandbox_identities_v1_integration_sandbox_identities_get: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
        };
    };
    create_sandbox_identities_v1_integration_sandbox_identities_post: {
        parameters: {
            query?: never;
            header?: never;
            path?: never;
            cookie?: never;
        };
        requestBody: {
            content: {
                "application/json": components["schemas"]["SandboxIdentitiesBody"];
            };
        };
        responses: {
            /** @description Successful Response */
            201: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
    retire_sandbox_identity_v1_integration_sandbox_identities__principal_id__retire_post: {
        parameters: {
            query?: never;
            header?: never;
            path: {
                principal_id: string;
            };
            cookie?: never;
        };
        requestBody?: never;
        responses: {
            /** @description Successful Response */
            200: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": {
                        [key: string]: unknown;
                    };
                };
            };
            /** @description Validation Error */
            422: {
                headers: {
                    [name: string]: unknown;
                };
                content: {
                    "application/json": components["schemas"]["HTTPValidationError"];
                };
            };
        };
    };
}
