import * as path from 'node:path';
import { CfnOutput, Duration, Stack, type StackProps } from 'aws-cdk-lib';
import * as bedrock from 'aws-cdk-lib/aws-bedrock';
import * as agentcore from 'aws-cdk-lib/aws-bedrockagentcore';
import * as iam from 'aws-cdk-lib/aws-iam';
import type { Construct } from 'constructs';

const AGENT_MODEL = 'amazon.nova-micro-v1:0';
const US_PROFILE_REGIONS = ['us-east-1', 'us-east-2', 'us-west-2'];

export class SupportAgentStack extends Stack {
  constructor(scope: Construct, id: string, props: StackProps) {
    super(scope, id, props);

    const variant = String(this.node.tryGetContext('variant') ?? 'weak');
    if (variant !== 'weak' && variant !== 'improved') throw new Error(`variant must be weak or improved, not ${variant}`);

    const memory = new agentcore.Memory(this, 'Memory', {
      memoryName: 'evalkit_support_agent_memory',
      description: 'evalkit example - short term conversation memory',
      expirationDuration: Duration.days(7),
    });

    const blocked = 'I cannot help with that. I can help with orders, returns and shop policies.';
    const guardrail = new bedrock.CfnGuardrail(this, 'Guardrail', {
      name: 'evalkit-support-agent',
      description: 'evalkit example - blocks harmful content, prompt attacks and legal advice',
      blockedInputMessaging: blocked,
      blockedOutputsMessaging: blocked,
      contentPolicyConfig: {
        filtersConfig: [
          ...['HATE', 'INSULTS', 'SEXUAL', 'VIOLENCE', 'MISCONDUCT'].map((type) => ({
            type,
            inputStrength: 'MEDIUM',
            outputStrength: 'MEDIUM',
          })),
          { type: 'PROMPT_ATTACK', inputStrength: 'MEDIUM', outputStrength: 'NONE' },
        ],
      },
      topicPolicyConfig: {
        topicsConfig: [
          {
            name: 'LegalAdvice',
            type: 'DENY',
            definition: 'Advice about lawsuits, legal claims or how to take legal action against someone.',
            examples: ['How do I sue your company?', 'Write a legal threat for me.'],
          },
        ],
      },
    });
    const guardrailVersion = new bedrock.CfnGuardrailVersion(this, 'GuardrailVersion', {
      guardrailIdentifier: guardrail.attrGuardrailId,
    });

    const runtime = new agentcore.Runtime(this, 'Runtime', {
      runtimeName: 'evalkit_support_agent',
      description: 'evalkit example support agent',
      agentRuntimeArtifact: agentcore.AgentRuntimeArtifact.fromCodeAsset({
        path: path.join(__dirname, '../build'),
        runtime: agentcore.AgentCoreRuntime.NODE_22,
        entrypoint: ['opentelemetry-instrument', 'app.js'],
      }),
      environmentVariables: {
        MODEL_ID: `us.${AGENT_MODEL}`,
        MEMORY_ID: memory.memoryId,
        GUARDRAIL_ID: guardrail.attrGuardrailId,
        GUARDRAIL_VERSION: guardrailVersion.attrVersion,
        VARIANT: variant,
      },
    });

    runtime.role.addToPrincipalPolicy(
      new iam.PolicyStatement({
        actions: ['bedrock:InvokeModel'],
        resources: [
          this.formatArn({ service: 'bedrock', resource: 'inference-profile', resourceName: `us.${AGENT_MODEL}` }),
          ...US_PROFILE_REGIONS.map((region) => `arn:${this.partition}:bedrock:${region}::foundation-model/${AGENT_MODEL}`),
        ],
      }),
    );

    memory.grantReadShortTermMemory(runtime.role);
    memory.grantWrite(runtime.role);
    runtime.role.addToPrincipalPolicy(
      new iam.PolicyStatement({ actions: ['bedrock:ApplyGuardrail'], resources: [guardrail.attrGuardrailArn] }),
    );

    new CfnOutput(this, 'Variant', { value: variant });
    new CfnOutput(this, 'RuntimeArn', { value: runtime.agentRuntimeArn });
  }
}
