import { z } from 'zod';
import { supportAgent } from './agent';
import { bedrockModel } from './bedrock';
import { agentCoreConversations } from './memory';
import { agentServer } from './server';
import { VARIANTS } from './variants';

const PORT = 8080;

const environment = z
  .object({
    MODEL_ID: z.string(),
    MEMORY_ID: z.string(),
    GUARDRAIL_ID: z.string(),
    GUARDRAIL_VERSION: z.string(),
    VARIANT: z.enum(['weak', 'improved']),
  })
  .parse(process.env);

const agent = supportAgent({
  model: bedrockModel({
    modelId: environment.MODEL_ID,
    guardrail: { id: environment.GUARDRAIL_ID, version: environment.GUARDRAIL_VERSION },
  }),
  conversations: agentCoreConversations(environment.MEMORY_ID),
  variant: VARIANTS[environment.VARIANT],
});

agentServer(agent).listen(PORT, '0.0.0.0');
