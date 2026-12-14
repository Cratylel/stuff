use super::*;
use serde::de::DeserializeOwned;

fn input<T: DeserializeOwned>(value: Value) -> T {
    serde_json::from_value(value).unwrap()
}

fn nodes() -> Value {
    json!([
        {"name":"MCP lab","kind":"room","size_mm":[4000,3000,2400]},
        {"name":"Parts rack","kind":"rack","parent":"MCP lab","size_mm":[1000,500,1800]},
        {"name":"Top","kind":"shelf","parent":"Parts rack","size_mm":[990,490,300],"position_mm":[5,5,1200]},
        {"name":"Components","kind":"organizer","parent":"Top","size_mm":[300,200,50],"grid":[2,2]}
    ])
}

async fn setup() -> StuffService {
    let service = StuffService::demo();
    input::<Layout>(json!({"nodes":nodes(),"preview":false}))
        .run(&service)
        .await
        .unwrap();
    service
}

#[tokio::test]
async fn preview_and_invalid_batches_leave_no_trace() {
    let service = StuffService::demo();
    let before = service.snapshot().await;
    let preview = input::<Layout>(json!({"nodes":nodes(),"preview":true}))
        .run(&service)
        .await
        .unwrap();
    assert_eq!(preview["saved"], false);
    assert!(preview["nodes"][0].get("id").is_none());
    for last in [
        json!({"name":"Overlap","kind":"bin","parent":"Top","size_mm":[10,10,10],"position_mm":[0,0,0]}),
        json!({"name":"Too big","kind":"drawer","parent":"Top","size_mm":[1000,500,500]}),
        json!({"name":"Bad grid","kind":"organizer","parent":"Top","size_mm":[100,50,40],"grid":[11,1]}),
        json!({"name":"Another room","kind":"room","parent":"Top","size_mm":[10,10,10]}),
    ] {
        let mut batch = nodes();
        batch.as_array_mut().unwrap().push(last);
        assert!(
            input::<Layout>(json!({"nodes":batch,"preview":false}))
                .run(&service)
                .await
                .is_err()
        );
    }
    let after = service.snapshot().await;
    assert_eq!(after.revision, before.revision);
    assert_eq!(after.nodes.len(), before.nodes.len());
    assert_eq!(
        after.organizer_templates.len(),
        before.organizer_templates.len()
    );
}

#[tokio::test]
async fn layout_commits_once_and_is_browsable() {
    let service = StuffService::demo();
    let before = service.snapshot().await.revision;
    let batch = json!({"nodes":nodes(),"preview":false});
    let result = input::<Layout>(batch.clone()).run(&service).await.unwrap();
    assert_eq!(result["nodes"][2]["position_mm"], json!([5, 5, 1200]));
    assert!(input::<Layout>(batch).run(&service).await.is_err());
    let s = service.snapshot().await;
    assert_eq!(s.revision, before + 1);
    let first = input::<Browse>(json!({"parent":"Components","limit":2}))
        .run(&s)
        .unwrap();
    assert_eq!(first["entries"][0]["cell"], "00");
    let last =
        input::<Browse>(json!({"parent":result["nodes"][3]["id"],"offset":first["next_offset"]}))
            .run(&s)
            .unwrap();
    assert_eq!(last["entries"][1]["cell"], "11");
    assert!(last.get("next_offset").is_none());
    assert!(input::<Browse>(json!({"limit":21})).run(&s).is_err());
}

async fn stock(service: &StuffService, args: Value) -> stuff_core::Result<Value> {
    input::<Restock>(args)
        .run(service, &service.snapshot().await)
        .await
}

#[tokio::test]
async fn stock_is_guarded_across_locations_and_found_by_number() {
    let service = setup().await;
    let new = json!({"new_name":"Ceramic 100nF","part_number":"ABC-007","destination":"Components / 00","expected_total":0,"quantity":5});
    let id = stock(&service, new.clone()).await.unwrap()["id"].clone();
    assert!(stock(&service, new).await.is_err());
    let request =
        json!({"part_id":id,"destination":"Components / 01","expected_total":5,"quantity":2});
    assert_eq!(stock(&service, request.clone()).await.unwrap()["total"], 7);
    assert!(stock(&service, request).await.is_err());
    for (quantity, destination) in [(0, "Components / 01"), (1, "Components"), (1, "Top")] {
        assert!(stock(&service,json!({"part_id":id,"destination":destination,"quantity":quantity,"expected_total":7})).await.is_err());
    }
    let snapshot = service.snapshot().await;
    let result = input::<Find>(json!({"query":"abc-007"}))
        .run(&snapshot)
        .unwrap();
    assert_eq!(result["parts"][0]["id"], id);
    assert_eq!(result["parts"][0]["total"], 7);
    let result = input::<Find>(json!({"query":id,"limit":1}))
        .run(&snapshot)
        .unwrap();
    assert_eq!(result["parts"][0]["locations"].as_array().unwrap().len(), 1);
    assert_eq!(result["next_offset"], 1);
    assert!(response(Err(StuffError::Conflict)).is_error.unwrap());
}

async fn edit(service: &StuffService, args: Value) -> stuff_core::Result<Value> {
    input::<Edit>(args)
        .run(service, &service.snapshot().await)
        .await
}

#[tokio::test]
async fn patch_preserves_unspecified_fields_descendants_and_stock() {
    let service = setup().await;
    stock(&service,json!({"new_name":"Part X","destination":"Components / 00","expected_total":0,"quantity":5})).await.unwrap();
    let before = service.snapshot().await;
    let read = input::<Browse>(json!({"parent":"Top"}))
        .run(&before)
        .unwrap();
    let shelf = &read["parent"]["id"];
    let revision = &read["revision"];
    let preview = json!({"id":shelf,"revision":revision,"z_mm":900,"preview":true});
    assert_eq!(
        edit(&service, preview).await.unwrap()["node"]["position_mm"],
        json!([5, 5, 900])
    );
    assert_eq!(service.revision().await, before.revision);
    for args in [
        json!({"id":shelf,"revision":revision,"z_mm":1700}),
        json!({"id":shelf,"revision":revision,"width_mm":100}),
        json!({"id":shelf,"revision":revision,"height_mm":0}),
        json!({"id":shelf,"revision":revision,"parent":"Components"}),
    ] {
        assert!(edit(&service, args).await.is_err());
    }
    let patch = json!({"id":shelf,"revision":revision,"name":"Middle","z_mm":900});
    let result = edit(&service, patch.clone()).await.unwrap();
    assert_eq!(result["node"]["size_mm"], read["parent"]["size_mm"]);
    assert_eq!(result["node"]["position_mm"], json!([5, 5, 900]));
    assert!(edit(&service, patch).await.is_err());
    let after = service.snapshot().await;
    assert_eq!(after.revision, before.revision + 1);
    assert_eq!(
        serde_json::to_value(before.stock).unwrap(),
        serde_json::to_value(&after.stock).unwrap()
    );
    for a in before.nodes.iter().filter(|n| n.name != "Top") {
        let b = after.nodes.iter().find(|n| n.id == a.id).unwrap();
        assert_eq!(
            serde_json::to_value(a).unwrap(),
            serde_json::to_value(b).unwrap()
        );
    }
    let parts = input::<Find>(json!({"query":"Part X"}))
        .run(&after)
        .unwrap();
    assert_eq!(
        parts["parts"][0]["locations"][0]["path"],
        "MCP lab / Parts rack / Middle / Components / 00"
    );
}

#[tokio::test]
async fn patches_avoid_direct_stock_and_can_move_a_subtree() {
    let service = setup().await;
    stock(&service,json!({"new_name":"Book","size_mm":[40,80,100],"destination":"Top","expected_total":0,"quantity":1})).await.unwrap();
    let s = service.snapshot().await;
    let org = s.nodes.iter().find(|n| n.name == "Components").unwrap();
    let lot = s
        .stock
        .iter()
        .find(|l| Some(l.location.node_id) == org.parent_id)
        .unwrap();
    let p = lot.placement.unwrap().position;
    assert!(p.x >= 300 || p.y >= 200);
    assert!(
        edit(
            &service,
            json!({"id":org.id,"revision":s.revision,"x_mm":p.x,"y_mm":p.y})
        )
        .await
        .is_err()
    );
    let result = edit(
        &service,
        json!({"id":org.id,"revision":s.revision,"parent":"MCP lab"}),
    )
    .await
    .unwrap();
    assert_eq!(result["node"]["id"], json!(org.id));
    assert_ne!(result["node"]["parent_id"], json!(org.parent_id));
}

/// Uses a dedicated, disposable database. Two independent MCP sessions share it.
#[tokio::test]
async fn postgres_clients_racing_to_replenish() {
    use rmcp::model::CallToolRequestParams;
    let Ok(url) = std::env::var("STUFF_MCP_TEST_DATABASE_URL") else {
        return;
    };
    let connect = async || {
        let service = StuffService::connect(url.clone()).await.unwrap();
        let (server, client) = tokio::io::duplex(8192);
        tokio::spawn(async move {
            Stuff(Mutex::new(service))
                .serve(server)
                .await
                .unwrap()
                .waiting()
                .await
                .unwrap();
        });
        ().serve(client).await.unwrap()
    };
    let first = connect().await;
    let second = connect().await;
    let tools = first.list_all_tools().await.unwrap();
    assert_eq!(tools.len(), 5);
    let params = |name, args: Value| {
        CallToolRequestParams::new(name).with_arguments(args.as_object().unwrap().clone())
    };

    let label = format!("Test {}", stuff_core::NodeId::new());
    let layout = json!({"preview":false,"nodes":[
        {"kind":"room","name":label,"size_mm":[4000,3000,2400]},
        {"kind":"organizer","name":"Tray","parent":label,"size_mm":[300,200,40],"grid":[2,2]}
    ]});
    let result = first
        .call_tool(params("create_layout", layout))
        .await
        .unwrap();
    assert_eq!(result.is_error, Some(false));
    let dest = format!("{label} / Tray / 01");
    let new = json!({"new_name":label,"quantity":3,"expected_total":0,"destination":dest});
    let result = first
        .call_tool(params("replenish_stock", new))
        .await
        .unwrap();
    let id = result.structured_content.unwrap()["id"].clone();
    let add = params(
        "replenish_stock",
        json!({"part_id":id,"quantity":2,"expected_total":3,"destination":dest}),
    );
    let (a, b) = tokio::join!(first.call_tool(add.clone()), second.call_tool(add));
    assert_ne!(a.unwrap().is_error, b.unwrap().is_error);
    let result = second
        .call_tool(params("find_parts", json!({"query":id})))
        .await
        .unwrap();
    assert_eq!(result.structured_content.unwrap()["parts"][0]["total"], 5);
    first.cancel().await.unwrap();
    second.cancel().await.unwrap();
}
