"""MCP client: load the tools of every configured MCP server (streamable HTTP) at startup."""

import asyncio
from dataclasses import dataclass

import structlog
from langchain_core.tools import BaseTool
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_mcp_adapters.sessions import Connection, StreamableHttpConnection

API_KEY_HEADER = "X-API-Key"
NO_TOOLS_ERROR = "no_tools"

log = structlog.get_logger()


@dataclass(frozen=True)
class McpServerStatus:
    name: str
    tools: tuple[str, ...]  # empty when the server is unavailable
    error: str | None  # exception type or `no_tools`; None when its tools loaded


async def load_mcp_tools(
    servers: dict[str, str], api_key: str | None, timeout_s: float
) -> tuple[list[BaseTool], list[McpServerStatus]]:
    """The tools of every reachable server, and each server's status. An unreachable server or
    one that lists no tools is logged and skipped, so the app runs without its tools."""
    # shortcut: tools fixed at startup, restart after the MCP server changes; reload per request
    # if servers become dynamic.
    headers = {API_KEY_HEADER: api_key} if api_key else {}
    connections: dict[str, Connection] = {
        name: StreamableHttpConnection(
            transport="streamable_http", url=url, headers=headers, timeout=timeout_s
        )
        for name, url in servers.items()
    }
    client = MultiServerMCPClient(connections)
    tools: list[BaseTool] = []
    statuses: list[McpServerStatus] = []
    for name, url in servers.items():
        try:
            loaded = await asyncio.wait_for(client.get_tools(server_name=name), timeout_s)
        except Exception as e:
            log.warning("mcp_server_unavailable", server=name, url=url, error=type(e).__name__)
            statuses.append(McpServerStatus(name=name, tools=(), error=type(e).__name__))
            continue
        if not loaded:
            log.warning("mcp_server_unavailable", server=name, url=url, error=NO_TOOLS_ERROR)
            statuses.append(McpServerStatus(name=name, tools=(), error=NO_TOOLS_ERROR))
            continue
        log.info("mcp_tools_loaded", server=name, tools=[t.name for t in loaded])
        statuses.append(McpServerStatus(name=name, tools=tuple(t.name for t in loaded), error=None))
        tools += loaded
    return tools, statuses
