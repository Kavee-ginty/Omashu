"""Pure checkpoint-leg boundaries. Return travel is not an outbound reservation."""
def leg_path(path,confirmed_index,pending_nodes):
    if not path:return []
    start=min(confirmed_index,len(path)-1)
    if path[start] in pending_nodes:return path[start:start+1]
    end=next((i for i in range(start+1,len(path)) if path[i] in pending_nodes),len(path)-1)
    return path[start:end+1]
