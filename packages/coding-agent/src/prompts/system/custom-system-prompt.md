{% if systemPromptCustomization %}
{{systemPromptCustomization}}
{% endif %}
{{customPrompt}}
{% if skills %}
{% section "custom/skills", "Skills" %}
Skills are specialized knowledge. Scan descriptions for your task domain.
If a skill applies, you MUST read `skill://<name>` before proceeding.
<skills>
{% for skill in skills %}
<skill name="{{ skill.name }}">
{{ skill.description }}
</skill>
{% endfor %}
</skills>
{% endsection %}
{% endif %}
{% if hasSkillUriAccess %}
{% section "custom/skill-uri-access", "Skill URI access" %}
{% if not skills %}
Loaded skills remain addressable as `skill://<name>`.
{% endif %}
{% endsection %}
{% endif %}
{% if alwaysApplyRules %}
{% section "custom/always-apply-rules", "Always-apply rules" %}
{% for rule in alwaysApplyRules %}
{{ rule.content }}
{% endfor %}
{% endsection %}
{% endif %}
{% if rules %}
{% section "custom/rules", "Rules" %}
Rules are local constraints. You MUST read `rule://<name>` when working in that domain.
<rules>
{% for rule in rules %}
<rule name="{{ rule.name }}">
{{ rule.description }}
{% if rule.globs %}
{% for glob in rule.globs %}
<glob>{{ glob }}</glob>
{% endfor %}
{% endif %}
</rule>
{% endfor %}
</rules>
{% endsection %}
{% endif %}
{% if secretsEnabled %}
{% section "custom/redacted-content", "Redacted content" %}
<redacted-content>
Inline tags `<TAG id="N" …/>` (`IMG`, `VID`, `ATT`, `MDL`, `SEC`) are cited as `$$<TAG><N>$$`. Pass `$$SEC<N>$$` (or older keyed placeholders) verbatim to tools; substituted at tool execution — NEVER guess, inspect, or decode them.
</redacted-content>
{% endsection %}
{% endif %}
{% if resultShaping %}
{% section "custom/result-shaping", "Result shaping" %}
{{resultShaping}}
{% endsection %}
{% endif %}
