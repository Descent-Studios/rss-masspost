import AtpAgent, { BskyAgent } from "@atproto/api";
import { parse } from "yaml"
import { readFileSync, existsSync, writeFileSync } from "node:fs"
import { exit } from "node:process";
import Parser from "rss-parser";
import { createClient } from "tumblr.js";

let configtext = undefined
try {
    configtext = readFileSync("config.yaml", {encoding: "utf-8"})
} catch (error) {
    console.error(error)
    console.log("make sure config.yaml exists and accessible!");
    exit(1)
}
let config = parse(configtext)

let rssParser = new Parser()
let feed = await rssParser.parseURL(config.feed)
console.log(`updating from "${feed.title}"`);

let past_guids = []
if (existsSync(config.data)) {
    past_guids = JSON.parse(readFileSync(config.data, {encoding: "utf-8"}))
}

let sorteditems = feed.items
sorteditems.sort((a, b) => {
    let date1 = new Date(a.isoDate)
    let date2 = new Date(b.isoDate)
    return date1 - date2
})

let canonicalitems = sorteditems.filter((val) => {
    return !past_guids.includes(val.guid)
})

console.log(`Posting ${canonicalitems.length} new items`);
if (canonicalitems.length == 0) {
    exit(0)
}

let posted_guids = feed.items.map((a) => a.guid)
writeFileSync(config.data, JSON.stringify(posted_guids))


//#region Bluesky
const bskyTitleLimit = 80
const bskyContentLimit = 120

if (config.integrations.bluesky) {
    console.log("Updating Bluesky...");
    
    let {service, username, password, include, exclude, sessionfile} = config.integrations.bluesky
    const agent = new AtpAgent({
        service
    })
    const session = (() => {
        try {
            let sessiondata = readFileSync(sessionfile, {encoding:"utf-8"})
            return JSON.parse(sessiondata)
        } catch (e) {
            return undefined
        }
    })()
    if (session) {
        agent.resumeSession(session)
    }
    else {
        await agent.login({
            identifier: username,
            password: password
        })
        writeFileSync(sessionfile, JSON.stringify(agent.session))
    }

    for (const item of canonicalitems) {
        if (include) {
            if (!item.categories.some((val) => {return include.includes(val)})) {
                continue
            }
        }
        if (exclude) {
            if (item.categories.some((val) => {return exclude.includes(val)})) {
                continue
            }
        }

        let title = item.title
        let content = item.contentSnippet
        let link = item.link
        if (title.length > bskyTitleLimit) {
            title = title.slice(0, bskyTitleLimit)
        }
        if (content.length > bskyContentLimit) {
            content = content.slice(0, bskyContentLimit)
        }
        let posttext = `${title}
${content}
${link}`
        // check for links
        let facets = []
        let urlregexp = /(?:http[s]?:\/\/.)?(?:www\.)?[-a-zA-Z0-9@%._\+~#=]{2,256}\.[a-z]{2,6}\b(?:[-a-zA-Z0-9@:%_\+.~#?&\/\/=]*)/g
        for (const match of posttext.matchAll(urlregexp)) {
            let facet = {
                index: {
                    byteStart: match.index,
                    byteEnd: match.index + match[0].length,
                },
                features: [
                    {
                        "$type": "app.bsky.richtext.facet#link",
                        "uri": match[0]
                    }
                ]
            }
            facets.push(facet)
        }
        await agent.post({
            text: posttext,
            facets
        })
    }
    console.log("Done with Bluesky");
    
}
//#endregion

//#region Discord
const discTitleLimit = 256
const discContentLimit = 4096

if (config.integrations.discord) {
    console.log("Updating Discord");
    let {url, include, exclude} = config.integrations.discord;
    for (const item of canonicalitems) {
        if (include) {
            if (!item.categories.some((val) => {return include.includes(val)})) {
                continue
            }
        }
        if (exclude) {
            if (item.categories.some((val) => {return exclude.includes(val)})) {
                continue
            }
        }

        let title = item.title
        let content = item.contentSnippet
        let link = item.link
        if (title.length > discTitleLimit) {
            title = title.slice(0, discTitleLimit)
        }
        if (content.length > discContentLimit) {
            content = content.slice(0, discContentLimit)
        }
        
        let body = {
            embeds: [
                {
                    title,
                    description: content,
                    timestamp: item.isoDate,
                    url: link
                }
            ]
        }
        console.log(body);
        
        let resp = await fetch(url, {
            method: "POST",
            headers: {
                "Content-Type": "application/json"
            },
            body: JSON.stringify(body)
        })
        if (resp.status != 204) {
            console.log(resp);
            
        }
    }
    console.log("Done with Discord");
}
//#endregion

//#region Tumblr
const tumTitleLimit = 4096
const tumContentLimit = 4096
if (config.integrations.tumblr) {
    console.log("Updating Tumblr...");
    
    let {blogidentifier, consumerkey, consumersecret, token, tokensecret, include, exclude} = config.integrations.tumblr
    const client = createClient({
        consumer_key: consumerkey,
        consumer_secret: consumersecret,
        token: token,
        token_secret: tokensecret
    })

    for (const item of canonicalitems) {
        if (include) {
            if (!item.categories.some((val) => {return include.includes(val)})) {
                continue
            }
        }
        if (exclude) {
            if (item.categories.some((val) => {return exclude.includes(val)})) {
                continue
            }
        }

        let title = item.title
        let content = item.contentSnippet
        let link = item.link
        if (title.length > tumTitleLimit) {
            title = title.slice(0, tumTitleLimit)
        }
        if (content.length > tumContentLimit) {
            content = content.slice(0, tumContentLimit)
        }

        // check for links
        let formatting = []
        let urlregexp = /(?:http[s]?:\/\/.)?(?:www\.)?[-a-zA-Z0-9@%._\+~#=]{2,256}\.[a-z]{2,6}\b(?:[-a-zA-Z0-9@:%_\+.~#?&\/\/=]*)/g
        for (const match of content.matchAll(urlregexp)) {
            let format = {
                start: match.index,
                end: match.index + match[0].length,
                type: "link",
                url: match[0]
            }
        }

        // console.log("["+item.categories.join(",").toLowerCase());
        
        
        await client.createPost(blogidentifier, {
            content: [
                {
                    "type": "text",
                    "text": item.title,
                    "subtype": "heading1"
                },
                {
                    type: "text",
                    "text": content,
                    formatting
                },
                {
                    type: "link",
                    url: link
                }
            ],
            date: item.isoDate,
            tags: item.categories,
            slug: item.guid,
            source_url: config.feed
        })
    }
    console.log("Done with Tumblr");
}
//#endregion