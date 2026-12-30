import type { Song } from './game';

// The year is the song's first release. We keep it here because Spotify only
// has the album date, which is wrong for remasters and compilations.
// An optional last field lists other artist names that count, separated by commas.
const list = `
1957|Elvis Presley|Jailhouse Rock|Elvis
1958|Chuck Berry|Johnny B. Goode
1961|Ben E. King|Stand by Me
1963|The Beatles|I Want to Hold Your Hand
1965|The Rolling Stones|(I Can't Get No) Satisfaction
1966|The Beach Boys|Good Vibrations
1967|Aretha Franklin|Respect
1968|Marvin Gaye|I Heard It Through the Grapevine
1969|Creedence Clearwater Revival|Bad Moon Rising|CCR
1970|Simon & Garfunkel|Bridge Over Troubled Water
1971|John Lennon|Imagine
1972|Stevie Wonder|Superstition
1973|Dolly Parton|Jolene
1974|ABBA|Waterloo
1975|Queen|Bohemian Rhapsody
1976|ABBA|Dancing Queen
1977|Bee Gees|Stayin' Alive
1977|Fleetwood Mac|Dreams
1978|Gloria Gaynor|I Will Survive
1979|The Clash|London Calling
1980|AC/DC|Back In Black
1981|Soft Cell|Tainted Love
1982|TOTO|Africa
1983|Eurythmics|Sweet Dreams (Are Made of This)
1984|Wham!|Wake Me Up Before You Go-Go
1985|Tears For Fears|Everybody Wants To Rule The World
1986|Europe|The Final Countdown
1987|Rick Astley|Never Gonna Give You Up
1988|Tracy Chapman|Fast Car
1989|Madonna|Like a Prayer
1990|MC Hammer|U Can't Touch This
1990|Sinéad O'Connor|Nothing Compares 2 U
1991|Nirvana|Smells Like Teen Spirit
1992|Whitney Houston|I Will Always Love You
1993|Haddaway|What Is Love
1995|Coolio|Gangsta's Paradise
1995|Oasis|Wonderwall
1996|Spice Girls|Wannabe
1997|The Verve|Bitter Sweet Symphony
1997|Robyn|Show Me Love
1998|Cher|Believe
1998|Britney Spears|...Baby One More Time
1999|Backstreet Boys|I Want It That Way
2000|*NSYNC|Bye Bye Bye
2001|Kylie Minogue|Can't Get You Out of My Head
2002|Eminem|Lose Yourself
2003|Beyoncé|Crazy In Love|JAY-Z
2003|OutKast|Hey Ya!
2004|Franz Ferdinand|Take Me Out
2005|Gorillaz|Feel Good Inc.
2006|Gnarls Barkley|Crazy
2007|Rihanna|Umbrella
2008|Coldplay|Viva La Vida
2009|Lady Gaga|Bad Romance
2009|Black Eyed Peas|I Gotta Feeling
2010|Robyn|Dancing On My Own
2010|Adele|Rolling in the Deep
2011|Avicii|Levels
2011|Gotye|Somebody That I Used To Know|Kimbra
2012|PSY|Gangnam Style
2013|Daft Punk|Get Lucky|Pharrell Williams,Pharrell
2013|Avicii|Wake Me Up|Aloe Blacc
2014|Taylor Swift|Shake It Off
2014|Mark Ronson|Uptown Funk|Bruno Mars
2015|Justin Bieber|Sorry
2016|Drake|One Dance
2017|Ed Sheeran|Shape of You
2017|Luis Fonsi|Despacito|Daddy Yankee
2018|Ariana Grande|thank u, next
2019|Billie Eilish|bad guy
2019|The Weeknd|Blinding Lights
2020|Dua Lipa|Levitating
2021|Olivia Rodrigo|drivers license
2022|Harry Styles|As It Was
2023|Miley Cyrus|Flowers
2024|Sabrina Carpenter|Espresso
2024|ROSÉ|APT.|Bruno Mars
`;

export const songs: Song[] = list.trim().split('\n').map((line) => {
  const [year, artist, title, also] = line.split('|');
  return { year: Number(year), artist, title, ...(also && { also: also.split(',') }) };
});
