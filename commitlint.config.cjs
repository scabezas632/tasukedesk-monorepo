// Enforces the commit format described in .claude/skills/commit-and-pr/SKILL.md
module.exports = {
  extends: ['@commitlint/config-conventional'],
  rules: {
    'header-max-length': [2, 'always', 72],
    'body-max-line-length': [2, 'always', 72],
    'subject-case': [2, 'never', ['sentence-case', 'start-case', 'pascal-case', 'upper-case']],
    'scope-enum': [
      2,
      'always',
      [
        'ticketing', 'escalations', 'products', 'contacts', 'identity', 'audit', 'canned-responses',
        'automations', 'analytics', 'knowledge', 'bulletins', 'privacy', 'scheduling', 'shared',
        'slack', 'email', 'linear', 'messaging',
        'sdk', 'widget', 'admin', 'contracts',
        'infra', 'docs', 'deps', 'tools', 'notifications',
      ],
    ],
  },
};
