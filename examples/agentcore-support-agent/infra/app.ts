import { App, Tags } from 'aws-cdk-lib';
import { SupportAgentStack } from './stack';

const app = new App();
const stack = new SupportAgentStack(app, 'EvalkitSupportAgentStack', {
  env: { region: 'us-east-1', ...(process.env.CDK_DEFAULT_ACCOUNT ? { account: process.env.CDK_DEFAULT_ACCOUNT } : {}) },
  description: 'evalkit example - support agent on AgentCore Runtime, safe to destroy',
});
Tags.of(stack).add('project', 'evalkit-support-agent');
