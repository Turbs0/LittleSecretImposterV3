// Each pair is [crewmate word, imposter word].
// The imposter's word is close to the crew word, so everyone must give a clue
// that fits their own word and listen for clues that feel slightly off.

const packs = {
  house: {
    label: '🏠 House',
    pairs: [
      ['Door', 'Window'],
      ['Sofa', 'Chair'],
      ['Kitchen', 'Dining Room'],
      ['Lamp', 'Lightbulb'],
      ['Fridge', 'Freezer'],
      ['Shower', 'Bath'],
      ['Roof', 'Ceiling'],
      ['Garage', 'Driveway'],
      ['Oven', 'Microwave'],
      ['Pillow', 'Blanket'],
      ['Toilet', 'Sink'],
      ['Desk', 'Table'],
      ['Curtains', 'Blinds'],
      ['Fan', 'Air Conditioner'],
      ['Stairs', 'Elevator'],
      ['Bedroom', 'Living Room'],
      ['House', 'Apartment'],
      ['Rug', 'Carpet'],
      ['Bookshelf', 'Cabinet'],
      ['Bin', 'Recycling']
    ]
  },
  places: {
    label: '🌍 Places',
    pairs: [
      ['School', 'College'],
      ['Cinema', 'Theatre'],
      ['Beach', 'Lake'],
      ['Hospital', 'Clinic'],
      ['Airport', 'Train Station'],
      ['Hotel', 'Apartment'],
      ['Restaurant', 'Cafe'],
      ['Library', 'Bookstore'],
      ['Museum', 'Gallery'],
      ['Gym', 'Swimming Pool'],
      ['Park', 'Playground'],
      ['Zoo', 'Aquarium'],
      ['Church', 'Mosque'],
      ['Office', 'Factory'],
      ['Mall', 'Market'],
      ['Forest', 'Jungle'],
      ['Mountain', 'Hill'],
      ['Castle', 'Palace']
    ]
  },
  gaming: {
    label: '🎮 Gaming',
    pairs: [
      ['Minecraft', 'Roblox'],
      ['PlayStation', 'Xbox'],
      ['Fortnite', 'Apex Legends'],
      ['Mario', 'Sonic'],
      ['Discord', 'Teamspeak'],
      ['Steam', 'Epic Games'],
      ['Among Us', 'Goose Goose Duck'],
      ['Nintendo', 'Sega'],
      ['Pokemon', 'Palworld'],
      ['Controller', 'Joystick'],
      ['Headset', 'Earbuds'],
      ['Zelda', 'Metroid']
    ]
  },
  food: {
    label: '🍕 Food',
    pairs: [
      ['Pizza', 'Burger'],
      ['Fries', 'Chips'],
      ['Cake', 'Brownie'],
      ['Pancake', 'Waffle'],
      ['Tea', 'Coffee'],
      ['Apple', 'Pear'],
      ['Hotdog', 'Sausage'],
      ['Spaghetti', 'Noodles'],
      ['Rice', 'Pasta'],
      ['Ice Cream', 'Frozen Yogurt'],
      ['Chicken', 'Turkey'],
      ['Biscuit', 'Cookie'],
      ['Soup', 'Stew'],
      ['Bacon', 'Ham']
    ]
  },
  animals: {
    label: '🐾 Animals',
    pairs: [
      ['Cat', 'Dog'],
      ['Lion', 'Tiger'],
      ['Horse', 'Donkey'],
      ['Whale', 'Shark'],
      ['Snake', 'Lizard'],
      ['Frog', 'Toad'],
      ['Duck', 'Goose'],
      ['Bee', 'Wasp'],
      ['Rabbit', 'Hamster'],
      ['Wolf', 'Fox'],
      ['Crocodile', 'Alligator'],
      ['Penguin', 'Puffin']
    ]
  },
  jobs: {
    label: '👔 Jobs',
    pairs: [
      ['Police', 'Security Guard'],
      ['Doctor', 'Nurse'],
      ['Teacher', 'Professor'],
      ['Chef', 'Baker'],
      ['Pilot', 'Astronaut'],
      ['Programmer', 'Engineer'],
      ['Actor', 'Singer'],
      ['Firefighter', 'Paramedic'],
      ['Farmer', 'Gardener'],
      ['Lawyer', 'Judge']
    ]
  },
  sports: {
    label: '⚽ Sports',
    pairs: [
      ['Football', 'Rugby'],
      ['Basketball', 'Netball'],
      ['Tennis', 'Badminton'],
      ['Cricket', 'Baseball'],
      ['Swimming', 'Diving'],
      ['Boxing', 'Wrestling'],
      ['Cycling', 'Running'],
      ['Skiing', 'Snowboarding'],
      ['Golf', 'Croquet'],
      ['Hockey', 'Lacrosse']
    ]
  },
  movies: {
    label: '🎬 Movies',
    pairs: [
      ['Batman', 'Superman'],
      ['Shrek', 'Fiona'],
      ['Iron Man', 'Captain America'],
      ['Deadpool', 'Wolverine'],
      ['Harry Potter', 'Hermione'],
      ['Spider-Man', 'Venom'],
      ['Thor', 'Loki'],
      ['Nemo', 'Dory'],
      ['Mufasa', 'Simba'],
      ['Joker', 'Riddler']
    ]
  }
};

module.exports = packs;
