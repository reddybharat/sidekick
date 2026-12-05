from app.core.config import Settings
from app.infra.mcp.client import McpServerStatus, load_mcp_tools

UNREACHABLE_MCP_URL = "http://127.0.0.1:1/search/mcp"
UNREACHABLE_DATABASE_URL = "postgresql+asyncpg://nobody:nobody@127.0.0.1:1/nothing"
FAST_TIMEOUT_S = 2.0


async def test_an_unreachable_server_is_skipped_with_its_error() -> None:
    tools, servers = await load_mcp_tools({"search": UNREACHABLE_MCP_URL}, None, FAST_TIMEOUT_S)

    assert tools == []
    assert len(servers) == 1
    assert (servers[0].name, servers[0].tools) == ("search", ())
    assert servers[0].error is not None


async def test_configured_servers_provide_the_skill_tools(mcp_servers: dict[str, str]) -> None:
    settings = Settings(database_url=UNREACHABLE_DATABASE_URL)
    loaded, servers = await load_mcp_tools(
        mcp_servers, settings.mcp_api_key, settings.mcp_timeout_s
    )
    tools = {t.name: t for t in loaded}

    assert {"web_search", "get_weather"} <= set(tools)
    assert all(isinstance(s, McpServerStatus) and s.error is None for s in servers)
    # Calls the real search providers (Tavily or DuckDuckGo), not an LLM.
    result = await tools["web_search"].ainvoke({"query": "Python programming language"})
    assert "(via " in str(result)
