import asyncio
from collections.abc import Awaitable

import structlog
from fastapi import APIRouter
from fastapi.responses import JSONResponse

from app.api.deps import ContainerDep
from app.api.schemas.status import McpServerOut, ModelStatusOut, SkillStatusOut, StatusOut
from app.container import Container
from app.infra.db import engine as db
from app.infra.embeddings import ollama

log = structlog.get_logger()
router = APIRouter(tags=["health"])


@router.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


async def _check(name: str, probe: Awaitable[None], timeout_s: float) -> bool:
    try:
        await asyncio.wait_for(probe, timeout_s)
    except Exception as exc:
        log.warning("readiness_check_failed", check=name, error=repr(exc))
        return False
    return True


async def _services(container: Container) -> dict[str, bool]:
    """Live probes of the services the app needs."""
    timeout_s = container.settings.readiness_timeout_s
    database, ollama_ok, embeddings = await asyncio.gather(
        _check("database", db.ping(container.engine), timeout_s),
        _check("ollama", ollama.ping(container.ollama_http), timeout_s),
        _check("embeddings", container.documents.check_embedding_model(), timeout_s),
    )
    return {"database": database, "ollama": ollama_ok, "embeddings": embeddings}


@router.get("/ready")
async def ready(container: ContainerDep) -> JSONResponse:
    checks = await _services(container)
    ok = all(checks.values())
    return JSONResponse(
        {"status": "ready" if ok else "not_ready", "checks": checks},
        status_code=200 if ok else 503,
    )


@router.get("/status")
async def status(container: ContainerDep) -> StatusOut:
    """Live services plus what startup configured: chat models, MCP servers and skills."""
    factory = container.model_factory
    return StatusOut(
        services=await _services(container),
        tracing=container.langfuse is not None,
        models=[
            ModelStatusOut(
                id=spec.id, provider=spec.provider, model_name=spec.model_name, available=available
            )
            for specs, available in ((factory.specs, True), (factory.skipped, False))
            for spec in specs
        ],
        mcp_servers=[
            McpServerOut(name=s.name, tools=list(s.tools), error=s.error)
            for s in container.mcp_servers
        ],
        skills=[
            SkillStatusOut(name=name, missing_tools=missing)
            for name, missing in container.skills.items()
        ],
    )
