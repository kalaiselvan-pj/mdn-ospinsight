# M Insight

The outside plant map for Medianet across Malé, Hulhumalé and Addu City.

M Insight is the map for the Medianet GPON network. Sign in, open the network on Google Maps, and work with the plant that is stored in a local PostgreSQL database. The map, reports, and splice diagrams all read that database.

## What you can do

- Sign in with the Medianet account.
- Open Reports to see how many spatial objects are stored, by network and by object class.
- Browse the network map. Plant draws when the zoom is 16 or closer. Switch the base map between Road, Terrain, Satellite, and Hybrid.
- Search for an object by name and open it on the map.
- Right-click an object to identify it, then view or edit attributes, relations, and files.
- Open a splice key diagram for a splice point or termination point. The diagram shows the splitters and spans stored for that point, including names, fiber counts, and connections.
- Draw buildings, cables, splices, termination points, access points, poles, slack loops, duct banks, aerial strands, plan lines, plan points, and documents.
- Use the sidebar for the network, default types, attributes, themes, bookmarks, geocoding, layer control, alarms, field notes, the log, and settings.

## Object classes

Building, Cable, Access Point, Splice Point, Termination Point, Plan Line, Plan Point, Pole, Slack Loop, Duct Bank, Aerial Strand, and Document.

## Use this application

The network is in `db/medianet_ospinsight.sql.gz`. Restore that file into a local PostgreSQL database that is only for this application.

1. Install Node.js and PostgreSQL.
2. Copy `.env.example` to `.env`.
3. Set `DATABASE_URL` to that local database, set `JWT_SECRET` to a long random string, and set `GOOGLE_MAPS_API_KEY`.
4. Install, restore, and start:

```
npm install
npm run restore
npm start
```

Open http://localhost:8080 and sign in as `Medianet_Edit`. The password is the Medianet account password. The restore loads that login with the network.

`npm run restore` writes only to the database named in `DATABASE_URL`.
