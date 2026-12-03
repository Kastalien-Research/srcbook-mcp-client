/* eslint-disable @typescript-eslint/no-explicit-any */

import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '@srcbook/components/src/components/ui/button';
import { Input } from '@srcbook/components/src/components/ui/input';

// What an MCP server asks for in an `input_required` result, keyed by identifiers it chose.
// Each entry is an elicitation: a URL to visit, or a form described by a JSON schema.
type InputRequestsType = Record<string, any>;
type InputResponsesType = Record<string, { action: string; content?: Record<string, unknown> }>;

type PropsType = {
  inputRequests: InputRequestsType;
  onRespond: (inputResponses: InputResponsesType) => void;
};

type FieldSchemaType = Record<string, any>;

function paramsOf(request: any): Record<string, any> {
  return request?.params ?? request ?? {};
}

function isUrlRequest(request: any) {
  return paramsOf(request).mode === 'url';
}

function fieldsOf(request: any): Array<[string, FieldSchemaType]> {
  return Object.entries(paramsOf(request).requestedSchema?.properties ?? {});
}

function optionsOf(schema: FieldSchemaType): Array<{ value: string; label: string }> | null {
  const titled = schema.oneOf ?? schema.anyOf;
  if (Array.isArray(titled)) {
    return titled.map((option: any) => ({
      value: String(option.const),
      label: option.title ?? String(option.const),
    }));
  }
  if (Array.isArray(schema.enum)) {
    return schema.enum.map((value: unknown, i: number) => ({
      value: String(value),
      label: schema.enumNames?.[i] ?? String(value),
    }));
  }
  return null;
}

function initialValue(schema: FieldSchemaType): unknown {
  if (schema.default !== undefined) return schema.default;
  if (schema.type === 'boolean') return false;
  if (schema.type === 'array') return [];
  return '';
}

function initialValues(inputRequests: InputRequestsType) {
  const values: Record<string, Record<string, unknown>> = {};
  for (const [key, request] of Object.entries(inputRequests)) {
    if (isUrlRequest(request)) continue;
    values[key] = Object.fromEntries(
      fieldsOf(request).map(([name, schema]) => [name, initialValue(schema)]),
    );
  }
  return values;
}

// Empty optional fields are left out, and numbers typed into a text box are sent as numbers.
function contentOf(request: any, values: Record<string, unknown>) {
  const content: Record<string, unknown> = {};
  for (const [name, schema] of fieldsOf(request)) {
    const value = values[name];
    if (schema.type === 'number' || schema.type === 'integer') {
      if (value !== '' && value !== undefined && !Number.isNaN(Number(value))) {
        content[name] = Number(value);
      }
    } else if (value !== '' && value !== undefined) {
      content[name] = value;
    }
  }
  return content;
}

function missingRequired(request: any, values: Record<string, unknown>) {
  const required: string[] = paramsOf(request).requestedSchema?.required ?? [];
  const content = contentOf(request, values);
  return required.filter((name) => content[name] === undefined);
}

export default function McpInputRequests({ inputRequests, onRespond }: PropsType) {
  const entries = Object.entries(inputRequests);
  const [values, setValues] = useState(() => initialValues(inputRequests));
  const [sent, setSent] = useState(false);

  const incomplete = entries.some(
    ([key, request]) =>
      !isUrlRequest(request) && missingRequired(request, values[key] ?? {}).length > 0,
  );

  function setValue(key: string, name: string, value: unknown) {
    setValues((current) => ({ ...current, [key]: { ...current[key], [name]: value } }));
  }

  function respond(action: 'accept' | 'decline') {
    const inputResponses: InputResponsesType = {};
    for (const [key, request] of entries) {
      inputResponses[key] =
        action === 'accept' && !isUrlRequest(request)
          ? { action, content: contentOf(request, values[key] ?? {}) }
          : { action };
    }
    setSent(true);
    onRespond(inputResponses);
  }

  const onlyUrls = entries.every(([, request]) => isUrlRequest(request));

  return (
    <form
      className="rounded-sm border p-3 flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!incomplete && !sent) respond('accept');
      }}
    >
      {entries.map(([key, request]) => {
        const params = paramsOf(request);

        if (isUrlRequest(request)) {
          return (
            <div key={key} className="flex flex-col gap-2 text-sm">
              {params.message ? <p>{params.message}</p> : null}
              <a
                href={params.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1.5 font-medium underline underline-offset-4 break-all"
              >
                Open {hostOf(params.url)} <ExternalLink size={14} className="shrink-0" />
              </a>
            </div>
          );
        }

        const required: string[] = params.requestedSchema?.required ?? [];

        return (
          <div key={key} className="flex flex-col gap-3 text-sm">
            {params.message ? <p>{params.message}</p> : null}
            {fieldsOf(request).map(([name, schema]) => (
              <Field
                key={name}
                id={`${key}-${name}`}
                name={name}
                schema={schema}
                required={required.includes(name)}
                value={values[key]?.[name]}
                onChange={(value) => setValue(key, name, value)}
              />
            ))}
          </div>
        );
      })}

      <div className="flex items-center justify-end gap-2">
        <Button
          type="button"
          variant="secondary"
          disabled={sent}
          onClick={() => respond('decline')}
        >
          Decline
        </Button>
        <Button type="submit" disabled={incomplete || sent}>
          {onlyUrls ? 'Done' : 'Submit'}
        </Button>
      </div>
    </form>
  );
}

function hostOf(url: string) {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

function Field(props: {
  id: string;
  name: string;
  schema: FieldSchemaType;
  required: boolean;
  value: unknown;
  onChange: (value: unknown) => void;
}) {
  const { id, name, schema, required, value, onChange } = props;
  const label = schema.title ?? name;
  const options = optionsOf(schema.type === 'array' ? (schema.items ?? {}) : schema);
  const selectClassName =
    'h-8 w-full rounded-sm border border-input bg-transparent px-2 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';

  let control;

  if (schema.type === 'boolean') {
    control = (
      <input
        id={id}
        type="checkbox"
        className="h-4 w-4"
        checked={value === true}
        onChange={(e) => onChange(e.target.checked)}
      />
    );
  } else if (schema.type === 'array' && options) {
    const selected = Array.isArray(value) ? (value as string[]) : [];
    control = (
      <div className="flex flex-col gap-1">
        {options.map((option) => (
          <label key={option.value} className="flex items-center gap-2">
            <input
              type="checkbox"
              className="h-4 w-4"
              checked={selected.includes(option.value)}
              onChange={(e) =>
                onChange(
                  e.target.checked
                    ? [...selected, option.value]
                    : selected.filter((v) => v !== option.value),
                )
              }
            />
            {option.label}
          </label>
        ))}
      </div>
    );
  } else if (options) {
    control = (
      <select
        id={id}
        className={selectClassName}
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      >
        {schema.default === undefined ? <option value="">Choose…</option> : null}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    );
  } else if (schema.type === 'number' || schema.type === 'integer') {
    control = (
      <Input
        id={id}
        type="number"
        min={schema.minimum}
        max={schema.maximum}
        step={schema.type === 'integer' ? 1 : 'any'}
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  } else {
    control = (
      <Input
        id={id}
        type={schema.format === 'email' ? 'email' : schema.format === 'uri' ? 'url' : 'text'}
        minLength={schema.minLength}
        maxLength={schema.maxLength}
        value={String(value ?? '')}
        onChange={(e) => onChange(e.target.value)}
      />
    );
  }

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
        {required ? <span className="text-sb-red-80"> *</span> : null}
      </label>
      {schema.description ? (
        <p className="text-xs text-tertiary-foreground">{schema.description}</p>
      ) : null}
      {control}
    </div>
  );
}
