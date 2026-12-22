# Workout Calendar

An offline workout log built with React Native and Expo. Choose a date, record sets and check the last session for an exercise before deciding what to lift next.

## Choose an edition

| Edition | Start here | Storage |
| --- | --- | --- |
| Mobile | [App.js](App.js) | AsyncStorage on the device |
| Standalone web | [web/index.html](web/index.html) | Browser local storage |

The mobile app includes exercise history and a rank system based on changes in estimated one-rep max. The single-file web edition focuses on the exercise list, calendar and set logging. The two editions store data separately.

## Run the mobile app

Use Node.js and npm compatible with the Expo SDK pinned in [package.json](package.json). From the repository root, run the commands below.

```sh
npm ci
npm start
```

Open the development server in a compatible Expo client or simulator. For an independent EAS build, link your own Expo project. The repository omits personal account and project identifiers.

## Try the web edition

Open `web/index.html` directly or serve the folder locally.

```sh
python -m http.server 8000 --bind 127.0.0.1 --directory web
```

Go to [localhost:8000](http://localhost:8000/). Create a custom exercise, add two sets on today's date and reload. Confirm both sets remain, then log a different weight on another date and check that the original entry is unchanged.

There is no account or cloud sync. Clearing browser or app storage removes the corresponding history.

## Attribution

The Expo starter license is preserved in [EXPO-LICENSE.txt](EXPO-LICENSE.txt).
