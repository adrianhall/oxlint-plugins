/**
 * @file Tests explicit gateway routing at Workers AI and provider call sites.
 */

import { RuleTester } from 'vite-plus/lint/plugins-dev';
import { describe, it } from 'vite-plus/test';
import { requireAiGatewayRule } from '../../src/rules/require-ai-gateway.ts';

RuleTester.describe = describe;
RuleTester.it = it;

const tester = new RuleTester({ languageOptions: { sourceType: 'module' } });
const missingId = [{ messageId: 'missingGatewayId' }];
const missingUrl = [{ messageId: 'missingGatewayUrl' }];

tester.run('require-ai-gateway', requireAiGatewayRule, {
  valid: [
    'await env.AI.run(model, input, { gateway: { id: "default" } });',
    'await this.env["AI"]["run"](model, input, { gateway: { id: env.AI_GATEWAY_ID } });',
    'const ai = env.AI; ai.run(model, input, { gateway: { id: "prod" } });',
    'await env.AI.gateway(`prod`).getUrl("openai");',
    'await stmt.run(); await router.gateway();',
    'let id = env.GATEWAY; const shared = { id }; const options = { gateway: { ...shared } }; env.AI.run(model, input, options);',
    'function makeOptions(id) { return { gateway: { id } }; } env.AI.run(model, input, makeOptions(env.GATEWAY));',
    'const makeOptions = () => ({ gateway: { id: "prod" } }); env.AI.run(model, input, makeOptions());',
    'const shared = { id: "" }; env.AI.run(model, input, { gateway: { ...shared, id: "prod" } });',
    'import { createAI as setup } from "agents/models/ai-sdk"; setup({ binding: env.AI, id: "prod" });',
    'import * as ai from "agents/models/pi-ai"; ai.createAI({ gateway: { id: "prod" } });',
    'import { createAI } from "agents/models/ai-sdk"; createAI({ gateway: "prod" });',
    'import { createWorkersAI } from "workers-ai-provider"; createWorkersAI({ binding: env.AI, gateway: { id: "prod" } });',
    'import { createAiGateway } from "ai-gateway-provider"; createAiGateway({ gateway: "prod" });',
    'import { createAiGateway } from "ai-gateway-provider"; createAiGateway({ binding: env.AI.gateway("prod") });',
    'import OpenAI from "openai"; new OpenAI({ baseURL: "https://gateway.ai.cloudflare.com/v1/account/prod/compat" });',
    'import { Anthropic as Client } from "@anthropic-ai/sdk"; new Client({ baseURL: await env.AI.gateway("prod").getUrl("anthropic") });',
    'import "openai"; await import("@anthropic-ai/sdk");',
    'import { createOpenAI } from "@ai-sdk/openai"; createOpenAI();',
    'import { createAI } from "other-package"; createAI();',
    'import { createAI } from "agents/models/ai-sdk"; function example(createAI) { createAI(); }',
    'import OpenAI from "openai"; function example(OpenAI) { new OpenAI(); }'
  ],
  invalid: [
    {
      filename: '/app/src/routes/chat.ts',
      code: 'await env.AI.run(model, input);',
      errors: [{ messageId: 'missingGatewayOptions' }]
    },
    {
      filename: '/app/tests/chat.test.ts',
      code: 'await env.AI.run(model, input, {});',
      errors: [{ messageId: 'missingGatewayOptions' }]
    },
    {
      filename: '/app/infrastructure/ai/gateway-chat.ts',
      code: 'await env.AI.run(model, input, { gateway: {} });',
      errors: missingId
    },
    ...['null', 'undefined', 'void 0', "''", "'  '", '``', '42'].map((id) => ({
      code: `env.AI.run(model, input, { gateway: { id: ${id} } });`,
      errors: missingId
    })),
    { code: 'const id = ""; env.AI.run(model, input, { gateway: { id } });', errors: missingId },
    {
      code: 'const shared = { id: null }; env.AI.run(model, input, { gateway: { id: "prod", ...shared } });',
      errors: missingId
    },
    { code: 'env.AI.gateway();', errors: missingId },
    { code: 'env.AI.gateway(" ");', errors: missingId },
    {
      code: 'import { createAI as setup } from "agents/models/ai-sdk"; setup({ binding: env.AI });',
      errors: missingId
    },
    { code: 'import * as ai from "agents/models/pi-ai"; ai.createAI({ gateway: { id: null } });', errors: missingId },
    {
      code: 'import { createWorkersAI as setup } from "workers-ai-provider"; setup({ gateway: { id: "" } });',
      errors: missingId
    },
    {
      code: 'import { createAiGateway } from "ai-gateway-provider"; createAiGateway({ gateway: undefined });',
      errors: missingId
    },
    {
      code: 'import { createAiGateway } from "ai-gateway-provider"; createAiGateway({ binding: env.AI.gateway("") });',
      errors: missingId
    },
    { code: 'import OpenAI from "openai"; new OpenAI();', errors: missingUrl },
    { code: 'import OpenAI from "openai"; new OpenAI({ baseURL: "https://api.openai.com/v1" });', errors: missingUrl },
    {
      code: 'import OpenAI from "openai"; new OpenAI({ baseURL: "https://gateway.ai.cloudflare.com/v1/account//compat" });',
      errors: missingUrl
    },
    { code: 'import * as sdk from "@anthropic-ai/sdk"; new sdk.Anthropic({ baseURL: null });', errors: missingUrl }
  ]
});
