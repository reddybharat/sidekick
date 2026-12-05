from pydantic import BaseModel


class ModelStatusOut(BaseModel):
    id: str
    provider: str
    model_name: str
    available: bool  # its provider has an API key; the model is not pinged


class McpServerOut(BaseModel):
    name: str
    tools: list[str]
    error: str | None


class SkillStatusOut(BaseModel):
    name: str
    missing_tools: list[str]  # empty when the skill is enabled


class StatusOut(BaseModel):
    services: dict[str, bool]
    tracing: bool
    models: list[ModelStatusOut]
    mcp_servers: list[McpServerOut]
    skills: list[SkillStatusOut]
