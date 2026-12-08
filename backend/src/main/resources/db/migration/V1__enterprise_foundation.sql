create table user_profile (
    id uuid primary key,
    tenant_id uuid not null,
    owner_id uuid not null,
    preferences jsonb not null default '{}'::jsonb check (jsonb_typeof(preferences) = 'object'),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (tenant_id, owner_id)
);

create table connection_descriptor (
    tenant_id uuid not null,
    owner_id uuid not null,
    id uuid not null,
    provider varchar(24) not null check (provider in ('POWER_BI', 'FABRIC', 'AZURE_AS', 'SSAS', 'LOCAL_AS')),
    display_name varchar(256) not null,
    workspace_id uuid,
    semantic_model_id uuid,
    server_name varchar(512),
    catalog_name varchar(512),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (tenant_id, owner_id, id),
    foreign key (tenant_id, owner_id) references user_profile (tenant_id, owner_id)
);

create table recent_connection (
    tenant_id uuid not null,
    owner_id uuid not null,
    connection_id uuid not null,
    last_used_at timestamptz not null,
    primary key (tenant_id, owner_id, connection_id),
    foreign key (tenant_id, owner_id, connection_id)
        references connection_descriptor (tenant_id, owner_id, id) on delete cascade
);
create index recent_connection_by_owner on recent_connection (tenant_id, owner_id, last_used_at desc);

create table validation_job (
    tenant_id uuid not null,
    owner_id uuid not null,
    id uuid not null,
    kind varchar(24) not null check (kind in ('PIVOT', 'FILE', 'SEMANTIC_MODEL', 'NOTEBOOK', 'PIPELINE')),
    state varchar(32) not null check (state in (
        'QUEUED', 'RUNNING', 'WAITING_FOR_AUTH', 'CANCELLATION_REQUESTED', 'CANCELLED', 'SUCCEEDED', 'FAILED'
    )),
    idempotency_key varchar(128),
    input_version integer not null check (input_version > 0),
    input_descriptor jsonb not null check (jsonb_typeof(input_descriptor) = 'object'),
    available_at timestamptz not null default now(),
    lease_until timestamptz,
    lease_fence bigint not null default 0 check (lease_fence >= 0),
    attempt_count integer not null default 0 check (attempt_count >= 0),
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    primary key (tenant_id, owner_id, id),
    unique (tenant_id, owner_id, kind, idempotency_key),
    foreign key (tenant_id, owner_id) references user_profile (tenant_id, owner_id)
);
create index validation_job_ready on validation_job (available_at, created_at) where state = 'QUEUED';
create index validation_job_lease on validation_job (lease_until)
    where state in ('RUNNING', 'CANCELLATION_REQUESTED');

create table validation_job_event (
    tenant_id uuid not null,
    owner_id uuid not null,
    job_id uuid not null,
    event_seq bigint not null check (event_seq > 0),
    event_type varchar(48) not null,
    details jsonb not null default '{}'::jsonb,
    created_at timestamptz not null default now(),
    primary key (tenant_id, owner_id, job_id, event_seq),
    foreign key (tenant_id, owner_id, job_id)
        references validation_job (tenant_id, owner_id, id) on delete cascade
);

create table validation_job_result (
    tenant_id uuid not null,
    owner_id uuid not null,
    job_id uuid not null,
    result_version integer not null check (result_version > 0),
    payload jsonb not null,
    created_at timestamptz not null default now(),
    primary key (tenant_id, owner_id, job_id),
    foreign key (tenant_id, owner_id, job_id)
        references validation_job (tenant_id, owner_id, id) on delete cascade
);

create table audit_event (
    id bigint generated always as identity primary key,
    tenant_id uuid not null,
    actor_id uuid not null,
    action varchar(80) not null,
    outcome varchar(32) not null,
    target_id uuid,
    correlation_id uuid,
    created_at timestamptz not null default now()
);
create index audit_event_by_actor on audit_event (tenant_id, actor_id, created_at desc);
