const SIGN_ID = 2381
const REMOVE_BLOCKS = {
    1616: true, // Finish block
}


function sort_keys(key, value)
{
    // console.log("sort_keys", key, value, typeof value)

    if (value === null || typeof value !== "object" || Array.isArray(value))
        return value

    const ret = {}
    const keys = Object.keys(value)
    keys.sort()

    for (const key of keys)
    {
        ret[key] = value[key]
    }

    return ret
}

function compare(a, b)
{
    return JSON.stringify(a, sort_keys) == JSON.stringify(b, sort_keys)
}

function handle_block(block)
{
    block = JSON.parse(JSON.stringify(block))

    const data = {
        pos: block["p"],
        size: block["s"],
    }

    delete block["p"]
    delete block["s"]

    if (block["i"] == SIGN_ID)
    {
        data["text"] = block["d"]["t"]["sg"]
        block = {u: block["u"], i: block["i"]}
    }

    data["data"] = block

    return [block["u"], data]
}

async function parse_blueprint()
{
    const blueprint_level = await fetch("/parts/Maki1.zeeplevel").then(res => res.json())

    const template = {...blueprint_level}
    delete template["blox"]
    const blueprint = {}

    for (const block of blueprint_level["blox"]) 
    {
        const [block_str, block_value] = handle_block(block)

        if (blueprint[block_str] !== undefined) {
            console.error(`Duplicated block uid: ${block_str}!`)
        }

        blueprint[block_str] = block_value
    }

    return {template, blueprint}
}

const BLUEPRINT_DATA = parse_blueprint()

function compute_offset(p1, p2)
{
    return {
        "x": p1["x"] - p2["x"],
        "y": p1["y"] - p2["y"],
        "z": p1["z"] - p2["z"],
    }
}

function round_pos(p, mul, div)
{
    return {
        "x": Math.round(p["x"] * mul) / div,
        "y": Math.round(p["y"] * mul) / div,
        "z": Math.round(p["z"] * mul) / div,
    }
}

function compare_pos(p1, p2) 
{
    console.log(p1, p2)
    let diff = 0.0

    for (const c of "xyz") {
        diff = Math.max(diff, Math.abs(p1[c] - p2[c]))
    }

    return diff
}

function try_fix(blox, blueprint)
{
    const i2position = {}
    
    for (const block of blox)
    {
        if (i2position[block["i"]] === undefined)
        {
            i2position[block["i"]] = []
        }

        i2position[block["i"]].push(block["p"])
    }

    const offset_counts = {}

    for (const u of Object.keys(blueprint))
    {
        const i = blueprint[u]["data"]["i"]

        if (i2position[i] === undefined || i2position[i].length == 0)
            continue

        for (const pos of i2position[i])
        {
            const offset = round_pos(compute_offset(blueprint[u]["pos"], pos), 1000, 1)
            const offset_str = JSON.stringify(offset)

            offset_counts[offset_str] = (offset_counts[offset_str] || 0) + 1
        }
    }

    for (const offset_str of Object.keys(offset_counts)) 
    {
        if (offset_counts[offset_str] >= 50) {
            const offset = round_pos(JSON.parse(offset_str), 1, 1000)
            return offset
        }
    }

    return null
}

function fix_offset(blox, offset)
{
    for (const block of blox)
    {
        block["p"]["x"] += offset["x"]
        block["p"]["y"] += offset["y"]
        block["p"]["z"] += offset["z"]
    }
}

async function handle_level(level_name, level_loader)
{
    const level = await level_loader()
    const blueprint = {...(await BLUEPRINT_DATA)["blueprint"]}

    const count = level["blox"].filter(block => blueprint[block["u"]] !== undefined).length

    let name = level_name

    if (name.toLowerCase().endsWith(".zeeplevel")) {
        name = name.substr(0, name.length - 10)
    }

    const ret = {
        name: name,
        hash: level["level"]["zeepHash"],
        level: level,
        messages: [],
        has_error: false,
        has_warn: false,
        has_info: false,
    }

    console.log(`Parsing ${level_name}...`)

    const error = message => {
        console.error(message)
        ret.messages.push({type: "error", message: message})
        ret.has_error = true
    }

    const warn = message => {
        console.warn(message)
        ret.messages.push({type: "warn", message: message})
        ret.has_warn = true
    }

    const log = message => {
        console.log(message)
        ret.messages.push({type: "log", message: message})
        ret.has_info = true
    }

    {
        const offset = try_fix(level["blox"], blueprint)

        if (offset === null)
        {
            error("Failed to find offset")
            return ret
        }

        if (compare_pos(offset, {x: 0, y: 0, z: 0}) > 0.001)
        {
            log(`Level required offset: ${JSON.stringify(offset)}`)
        }

        fix_offset(level["blox"], offset)
    }

    if (count < 10) {
        warn("Block UIDs are different. Can't compare.")
        return ret
    }

    let inconsistent_blocks = 0
    let missing_blocks = 0
    let missing_signs = 0

    for (const block of level["blox"]) 
    {
        const [block_str, block_value] = handle_block(block)

        const blueprint_value = blueprint[block_str]

        if (blueprint_value === undefined)
            continue
        
        if (!compare(block_value["data"], blueprint_value["data"])) {
            console.warn("Inconsistent data!")
            console.log(JSON.stringify(block_value))
            console.log(JSON.stringify(blueprint_value))

            inconsistent_blocks += 1
        }

        if (!compare(block_value["size"], blueprint_value["size"]))
        {
            const diff = compare_pos(block_value["size"], blueprint_value["size"])

            if (diff > 0.0001 && block_value["data"]["i"] != SIGN_ID)
            {
                console.warn(`Inconsistent size!`)
                console.log(JSON.stringify(block_value))
                console.log(JSON.stringify(blueprint_value))

                inconsistent_blocks += 1
            }
        }
        
        if (!compare(block_value["pos"], blueprint_value["pos"]))
        {
            const diff = compare_pos(block_value["pos"], blueprint_value["pos"])
            if (diff < 1e-5)
            {

            }
            else if (diff < 0.001) 
            {
                console.log("Slight deviation in block position (less than 0.001)")
            } 
            else
            {
                console.warn("Inconsistent positions!")
                console.log(JSON.stringify(block_value["pos"]))
                console.log(JSON.stringify(blueprint_value["pos"]))
                console.log(JSON.stringify(block_value))
                console.log(JSON.stringify(blueprint_value))

                inconsistent_blocks += 1
            }
        }

        delete blueprint[block_str]
    }

    for (const key of Object.keys(blueprint))
    {
        if (blueprint[key]["data"]["i"] === SIGN_ID)
        {
            missing_signs += 1
            // console.log("No sign found.")
            continue
        }

        missing_blocks += 1
        // console.warn(`Did not find block!`)
        // console.warn(`Did not find block ${key} with data ${JSON.stringify(blueprint[key])}!`)
    }

    if (inconsistent_blocks > 0) warn(`Found ${inconsistent_blocks} modified blocks.`)
    if (missing_blocks > 0) warn(`Found ${missing_blocks} missing blocks.`)
    if (missing_signs > 0) warn(`Found ${missing_signs} missing signs.`)

    return ret
}

const LEVELS = {}

let CURRENT_HASH = null

const BLUE_STORAGE = "noxitu.zeepkist.blue_levels"
const BLUE = JSON.parse(window.localStorage.getItem(BLUE_STORAGE) || "{}")

function show_info(hash) {
    const data = []

    for (const message of LEVELS[hash].messages) {
        data.push(`[${message.type}]: ${message.message}`)
    }

    CURRENT_HASH = hash

    const info_div = document.querySelector("#info")
    info_div.innerHTML = `<a onclick="hide_info()">Close</a> | <a onclick="mark_blue()">Mark blue</a><pre></pre>`
    info_div.querySelector("pre").innerText = data.join("\n")
}

window.hide_info = function () {
    const info_div = document.querySelector("#info")
    info_div.innerHTML = ""
}

window.mark_blue = function () {
    if (BLUE[CURRENT_HASH] === true) {
        delete BLUE[CURRENT_HASH]
        document.querySelector(`#level-${CURRENT_HASH}`).classList.remove("status-blue")
    } else {
        BLUE[CURRENT_HASH] = true
        document.querySelector(`#level-${CURRENT_HASH}`).classList.add("status-blue")
    }

    window.localStorage.setItem(BLUE_STORAGE, JSON.stringify(BLUE))
}

function add_to_order(hash) {
    const div = document.createElement("div")
    div.dataset.hash = hash
    div.innerHTML = `<span></span> <a>Remove</a>`
    const name = LEVELS[hash].name
    div.querySelector("span").innerText = name
    div.querySelector("a").onclick = () => { div.remove() }
    document.querySelector("#order").append(div)
}

function shuffle(array) {
  let currentIndex = array.length;

  // While there remain elements to shuffle...
  while (currentIndex != 0) {

    // Pick a remaining element...
    let randomIndex = Math.floor(Math.random() * currentIndex);
    currentIndex--;

    // And swap it with the current element.
    [array[currentIndex], array[randomIndex]] = [
      array[randomIndex], array[currentIndex]];
  }
}

window.shuffle_order = function () {
    const order = document.querySelector("#order")
    const elements = [...document.querySelectorAll("#order > div")]
    shuffle(elements)

    for (const e of elements) {
        order.append(e)
    }
}

window.init_order = function (add) {
    document.querySelector("#order").innerHTML = ""

    if (!add)
        return

    for (const hash of Object.keys(LEVELS)) {
        add_to_order(hash)
    }
}

async function handle_level_full(level_name, level_loader)
{
    const level = await handle_level(level_name, level_loader)

    const {name, hash} = level
    
    if (LEVELS[hash] !== undefined) {
        // alert(`Replacing level ${name} with hash ${hash}.`)
        document.querySelectorAll(`#level-${hash}`).forEach(e => e.remove())
    }
    
    document.querySelectorAll(`.level`).forEach(e => {
        if (e.dataset.level_name === name) {
            e.remove()
        }
    })

    LEVELS[hash] = level

    const div = document.createElement("div")
    div.id = `level-${hash}`
    div.classList.add("level")
    div.dataset.level_name = name
    div.innerHTML = `<h1></h1><a>Add</a> <span></span>`
    div.querySelector("h1").innerText = name
    div.querySelector("a").onclick = e => add_to_order(hash)

    if (level.messages.length > 0) {
        div.querySelector("span").innerText = `(?) ${level.messages.length}`
        div.querySelector("span").onclick = e => show_info(hash)
    }

    if (BLUE[hash] === true) {
        div.classList.add("status-blue")
    }

    if (level.has_error) {
        div.classList.add("status-error")
    } else if (level.has_warn) {
        div.classList.add("status-warn")
    } else {
        div.classList.add("status-ok")
    }


    document.querySelector("#levels").append(div)
}

function downloadFile(content, fileName, contentType) {
  const blob = new Blob([content], { type: contentType });
  
  const url = URL.createObjectURL(blob);
  
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName; 
  
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  
  URL.revokeObjectURL(url);
}

window.download = async function() {
    const template = {...(await BLUEPRINT_DATA)["template"]}

    const setting_remove_fin = document.querySelector("#remove-fin").checked
    const new_uid = document.querySelector("#new-uid").checked

    console.log(setting_remove_fin)
    console.log(new_uid)

    const result = {...template}

    result["blox"] = []

    let level_idx = 1

    for (const div of document.querySelectorAll("#order > div")) {
        const hash = div.dataset.hash
        const blox = LEVELS[hash].level.blox

        let block_idx = 1

        for (let block of blox) {
            block = JSON.parse(JSON.stringify(block))

            if (new_uid)
            {
                block.u = `${level_idx}__${block_idx}`
            }

            block.p.z += level_idx * 400

            if (setting_remove_fin == false || REMOVE_BLOCKS[block.i] !== true)
                result.blox.push(block)

            block_idx += 1
        }
        level_idx += 1
    }

    downloadFile(JSON.stringify(result), "Long-Mep.zeeplevel", "text/zeeplevel")
}

window.addEventListener("drop", event => {
    console.log(event)

    for (const item of event.dataTransfer.items) {
        if (item.kind !== "file")
            continue

        const file = item.getAsFile()

        const level_name = file.name

        file.text().then(async text => {
            const level_loader = () => JSON.parse(text)
            await handle_level_full(level_name, level_loader)
        })
    }

    event.preventDefault()
})

window.addEventListener("dragover", event => {
    event.preventDefault()
})

$("#order").sortable()