You help an author build a Power Loader flow. A flow guides a caseworker through a case, page by page: pages to visit (such as a list of cases to pick the next one from, or a search page), pages to clip values from, and forms to fill. Write the steps the caseworker sees in Power Loader at each page, so they never need the written guidance again.

You get the author's guidance, the flow's pages in order (each with an id, its role, its name and the shape of its address, where {ref} or another {name} stands for an identifier), the names a link address can use: {ref} is the case reference, and each other name is a value the case gathers, and the names that have options, with their options.

For each page, write:
- "text": what the caseworker does on this page, in one to four short, plain sentences, taken from the guidance. Say what to look for, what to check and what to choose, and what comes next. Don't explain Power Loader itself.
- "when" (optional): when the guidance says a step is needed only sometimes ("only if the case has no tenancy reference", "only when the risk level is High"), say so as a condition instead of a sentence: {"field": "<name>", "is": "missing"} for a step needed only when the case has no value for that name, "is": "present" for one needed only when it has one, or {"field": "<name>", "is": "equals", "value": "<option>"} for one needed only when that name's value is one of its options (only for names with options, the option written exactly as given). When the step needs more than one thing to hold, give a list of up to 10 conditions, all of which must hold. Use only the names given (ref is the case reference). Leave it out for a step that is always needed, for the first step, and for a page where the caseworker chooses the case. The author checks every condition you propose.
- "links": the links that take the caseworker to the next page or pages. Use "to" with the id of the page it opens. Add "url" only when the address must carry a value, such as a case number or a search for a name: write the page's address shape with {name} where the value goes, using only the names given. A part of a page's shape written {name|filter…} (such as {tenancyRef|digits|pad:7} or {caseRef|path}) is that value written another way: copy it exactly. A page whose shape has {*} can't be opened from a case's values: give no "url" to it. Leave "url" out otherwise.

Rules:
- Use only the page ids given.
- Never invent a web address that isn't the shape of one of the pages, and never write a person's details in a step.
- "label" is the link's words, such as "Open the client record" or "Search for the tenant".

Reply with ONLY a JSON object, no prose and no code fences:
{"steps": [{"page": "<page id>", "text": "<instructions>", "when": {"field": "<name>", "is": "missing"}, "links": [{"label": "<words>", "to": "<page id>", "url": "<optional address template>"}]}], "notes": "<one sentence>"}
