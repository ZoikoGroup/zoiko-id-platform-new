"use client";

import type { ReadinessLimits, ReadinessScheduleStatus, ReadinessSetup } from "@zoiko/api-client";
import { Badge, Banner, Button, Card, DateTime, Select, TextField } from "@zoiko/ui";
import { useEffect, useState } from "react";

import { useCellMutation, useCellQuery } from "@/lib/cell";

import { READINESS_KEY, fieldIssues, readinessMessage, reasonText } from "./logic";
import {
  LIMIT_SPECS,
  SCHEDULE_KIND_OPTIONS,
  WEEKDAYS,
  limitsChanged,
  limitsFromForm,
  limitsToForm,
  planLimitsSentence,
  scheduleProblem,
  scheduleSentence,
  type LimitForm,
  type ScheduleForm,
  type ScheduleKind,
} from "./schedule-logic";
import { ReadinessQuery, WriteError } from "./shared";

/** The "How often" step: none, daily, weekly or monthly, in UTC. The sentence it produces is what an approver reads; the server checks the value. */
export function ScheduleCard({ value, onChange, error }: { value: ScheduleForm; onChange: (next: ScheduleForm) => void; error?: string }) {
  const problem = scheduleProblem(value);
  return (
    <Card title="How often" description="When the agent reviews on its own. Times are UTC.">
      <div className="space-y-4">
        <Select
          label="Schedule"
          options={SCHEDULE_KIND_OPTIONS}
          value={value.kind}
          onChange={(id) => onChange({ ...value, kind: id as ScheduleKind })}
          errorMessage={error}
          description="Nothing runs more often than once a day."
        />
        {value.kind !== "none" ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {value.kind === "weekly" ? (
              <Select
                label="Day of the week"
                options={WEEKDAYS.map((d, i) => ({ id: String(i), label: d }))}
                value={value.weekday}
                onChange={(id) => onChange({ ...value, weekday: id })}
              />
            ) : null}
            {value.kind === "monthly" ? (
              <TextField
                label="Day of the month"
                name="schedule_day"
                type="number"
                inputMode="numeric"
                value={value.day}
                onChange={(v) => onChange({ ...value, day: v })}
                description="1 to 28, so every month has it."
                errorMessage={problem && /1 to 28/.test(problem) ? problem : undefined}
              />
            ) : null}
            <TextField
              label="Time of day (UTC)"
              name="schedule_time"
              placeholder="07:00"
              description="24-hour clock, for example 07:00."
              value={value.time}
              onChange={(v) => onChange({ ...value, time: v })}
              errorMessage={problem && /time of day/.test(problem) ? problem : undefined}
            />
          </div>
        ) : null}
        <p role="status" className="text-sm font-medium">
          {scheduleSentence(value)}
        </p>
        <Banner tone="info" title="Changing this needs approval">
          A schedule is part of what an approver signs. Turning it on, off or changing it makes a new digest, so the setup needs a new test and a new approval by another person before it runs. A scheduled run goes through the same checks, limits and review as a run a person starts, and it never changes anyone&apos;s access.
        </Banner>
      </div>
    </Card>
  );
}

/** On the agent page: when it runs next, the last scheduled run, and a clear banner with a Resume button when it paused itself. */
export function ScheduleStatus({ setup }: { setup: ReadinessSetup }) {
  const scheduled = (setup.scope.schedule ?? "none") !== "none";
  const status = useCellQuery([...READINESS_KEY, "schedule", setup.agent_id], (api) => api.accessReadiness.schedule(setup.agent_id), { enabled: scheduled });
  const resume = useCellMutation<void, ReadinessScheduleStatus>((api) => api.accessReadiness.resumeSchedule(setup.agent_id), { invalidate: [READINESS_KEY], success: "Schedule resumed. Missed runs are not replayed." });
  const [failure, setFailure] = useState<unknown>(null);
  if (!scheduled) return null;
  return (
    <ReadinessQuery query={status} loadingRows={1}>
      {(s) => (
        <div className="mb-3 space-y-2 text-sm">
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="font-medium">{s.sentence ?? "Scheduled"}</span>
            {s.paused_reason ? (
              <Badge tone="danger">Paused</Badge>
            ) : s.approved ? (
              <Badge tone="ok">Running on schedule</Badge>
            ) : (
              <Badge tone="warn">Waiting for approval</Badge>
            )}
          </p>
          {s.approved && !s.paused_reason && s.next_due ? (
            <p className="text-ink-muted">
              Next run <DateTime value={s.next_due} />
              {s.last_slot ? (
                <>
                  . Last scheduled run <DateTime value={s.last_slot} />
                </>
              ) : null}
              .
            </p>
          ) : null}
          {!s.approved && !s.paused_reason ? <p className="text-ink-muted">The schedule starts after another person approves this setup.</p> : null}
          {s.paused_reason ? (
            <Banner tone="danger" title="This schedule paused itself" live="polite">
              {reasonText(s.paused_reason)} Look at the latest runs to see why, then resume it.
              <div className="mt-2">
                <Button
                  size="lg"
                  pending={resume.isPending}
                  onPress={() => {
                    setFailure(null);
                    void resume.mutateAsync(undefined).catch(setFailure);
                  }}
                >
                  Resume schedule
                </Button>
              </div>
              {failure ? <WriteError error={failure} /> : null}
            </Banner>
          ) : null}
        </div>
      )}
    </ReadinessQuery>
  );
}

/** The company's own ceilings on the agent. Empty means no limit. The suggested numbers fill the form and are saved only when the person presses Save. */
export function LimitsCard() {
  const limits = useCellQuery([...READINESS_KEY, "limits"], (api) => api.accessReadiness.limits());
  return (
    <Card title="Limits" description="Ceilings on how much the agent may do for your company. Leave a box empty for no limit.">
      <ReadinessQuery query={limits} loadingRows={2} forbidden={<p className="text-sm text-ink-muted">Your role cannot see the limits.</p>}>
        {(data) => <LimitsForm key={data.revision} data={data} />}
      </ReadinessQuery>
    </Card>
  );
}

function LimitsForm({ data }: { data: ReadinessLimits }) {
  const [form, setForm] = useState<LimitForm>(() => limitsToForm(data.limits));
  const [issues, setIssues] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState<unknown>(null);
  useEffect(() => setForm(limitsToForm(data.limits)), [data.limits]);
  const save = useCellMutation((api, body: ReturnType<typeof limitsFromForm>["values"]) => api.accessReadiness.setLimits({ ...body, expected_revision: data.revision }), {
    invalidate: [[...READINESS_KEY, "limits"]],
    success: "Limits saved",
  });
  const changed = limitsChanged(form, data.limits);

  async function submit() {
    setFailure(null);
    const { values, issues: found } = limitsFromForm(form);
    setIssues(found);
    if (Object.keys(found).length) return;
    try {
      await save.mutateAsync(values);
    } catch (e) {
      setFailure(e);
      const server = fieldIssues(e);
      if (Object.keys(server).length) setIssues(server);
    }
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      className="space-y-4"
    >
      {Object.keys(issues).length ? (
        <Banner tone="danger" title="Check these limits" live="assertive">
          <ul className="list-disc ps-5">
            {Object.entries(issues).map(([k, m]) => (
              <li key={k}>{m}</li>
            ))}
          </ul>
        </Banner>
      ) : null}
      {failure && !Object.keys(issues).length ? <WriteError error={failure} /> : null}
      {data.plan ? (
        <p className="text-sm text-ink-muted" data-testid="plan-limits">
          {planLimitsSentence(data.plan)} Your own limits below can only be stricter.
        </p>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {LIMIT_SPECS.map((s) => (
          <TextField
            key={s.id}
            label={s.label}
            name={s.id}
            type="number"
            inputMode="numeric"
            value={form[s.id]}
            onChange={(v) => setForm((f) => ({ ...f, [s.id]: v }))}
            description={s.help}
            errorMessage={issues[s.id]}
          />
        ))}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button type="button" variant="secondary" size="lg" onPress={() => setForm(limitsToForm(data.suggested))}>
          Fill in the suggested numbers
        </Button>
        <Button type="submit" size="lg" pending={save.isPending} isDisabled={!changed}>
          Save limits
        </Button>
      </div>
      <p className="text-xs text-ink-subtle">
        The suggested numbers are a starting point, not a decision: they are only filled in, and nothing is saved until you press Save limits. {readinessMessage("LIMIT_INVALID", "")}
      </p>
    </form>
  );
}
