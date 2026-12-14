# Stuff MCP server

`stuff-mcp` runs over local stdio using the [official Rust SDK](https://github.com/modelcontextprotocol/rust-sdk).
It uses the same PostgreSQL database, migrations, validation and change notifications as the app.
The client starts the process. There is no HTTP listener.

## Connect a client

Build from the workspace root and export the app's database URL in the shell that launches the client.
For the temporary local database, run

```sh
cargo build -p stuff-mcp
export STUFF_DATABASE_URL='postgres://root:root@127.0.0.1:5432/stuff'
realpath target/debug/stuff-mcp
```

For [Codex](https://developers.openai.com/codex/mcp/), add the following to `~/.codex/config.toml`, replacing the command with the absolute path printed above. Restart the client from that shell.

```toml
[mcp_servers.stuff]
command = "/absolute/path/to/stuff/target/debug/stuff-mcp"
env_vars = ["STUFF_DATABASE_URL"]
```

For other clients, configure a stdio server with that executable and forward the same environment variable.
Keep credentials out of prompts and source control. The server requires the variable and exits if the database is unavailable.
Allow read tools for lookup and keep approval enabled for writes. For lookup alone, Codex can restrict this server with
`enabled_tools = ["find_parts", "browse_storage"]`.

## Inspect and patch one element

The examples are tool arguments. Replace example IDs and revisions with returned values.

1. Call `browse_storage` with `{}` to list rooms, or go straight to a known name, full path or UUID.

   ```json
   {"parent":"Workshop / West rack"}
   ```

2. Use a child ID as the next `parent` to descend one level. The response includes the path, revision, local dimensions, and a page of direct children, stock or cells. A cell rectangle is [x, y, width, depth] in mm.
3. To raise a shelf, call `edit_layout` with the shelf ID and the revision just read.

   ```json
   {"id":"3d661aca-80e2-47a5-b80c-12c082231dcc","revision":42,"z_mm":850}
   ```

Only supplied fields change. You can patch `name`, `parent`, `x_mm`, `y_mm`, `z_mm`, `width_mm`, `depth_mm` and `height_mm`. Children and stock stay attached. Moving to a different parent without coordinates finds a free position. When specifying a partial position in a new parent, omitted coordinates start at zero. Organizer sizes come from their templates.

Add `"preview":true` for a dry run. A save returns the new revision. If another client changed the database, browse again before retrying. No room document is required.

## Add a layout or just one child

Call `create_layout` with 1–32 entries in parent-first order. Existing parents work too. Dimensions are [width, depth, height] and local positions are [x, y, z], all in whole millimetres. Omit positions for automatic placement.

```json
{
  "preview": true,
  "nodes": [
    {"name":"Workshop","kind":"room","size_mm":[4000,3000,2400]},
    {"name":"West rack","kind":"rack","parent":"Workshop","size_mm":[900,400,2000]},
    {"name":"Shelf A","kind":"shelf","parent":"West rack","size_mm":[890,390,300],"position_mm":[5,5,600]},
    {"name":"Passives","kind":"organizer","parent":"Shelf A","size_mm":[300,200,40],"grid":[2,3]}
  ]
}
```

Inspect the preview and send the same entries with `preview` set to `false` to save. The batch succeeds or fails together. Organizer grids use fixed dividers and [rows, columns] from 1 to 10. Use `browse_storage` on the organizer to see actual cell keys.

## Look up parts and restock

- Call `find_parts` with `{"query":"100nF"}`. Matches include a total across all locations and up to three paths. Query by part UUID to page through every location.
- Both read tools default to eight results and accept `limit` from 1 to 20. Pass `next_offset` back as `offset` with the same query or parent for more.
- To add five units, pass the part UUID and the current total to `replenish_stock`.

```json
{"part_id":"8b2dfb83-e3cf-41fb-8d87-9d08eb7a2c94","expected_total":12,"quantity":5,"destination":"Passives / 00"}
```

If the total changed, check the stock before resubmitting. For a new part, use `new_name` in place of `part_id`, optional `part_number`, and `expected_total` of zero. Direct room, rack and shelf storage requires `size_mm` if the item has no dimensions yet.

## Tests

`cargo test -p stuff-mcp` runs in-memory checks. Setting `STUFF_MCP_TEST_DATABASE_URL` to a **disposable** database also exercises two simultaneous MCP sessions and conflicting writes. The test creates persistent example inventory in that database.
